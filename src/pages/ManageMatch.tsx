import React, { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { doc, getDocs, updateDoc, collection, query, where, onSnapshot, deleteDoc, deleteField } from 'firebase/firestore';
import { db } from '../firebase';
import type { Match, AppUser, Position, PlayerMatchStats } from '../types';
import { Navbar } from '../components/Navbar';
import { DndContext, pointerWithin, KeyboardSensor, PointerSensor, useSensor, useSensors, DragOverlay, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowLeft, Users, Shield, Save, X, PlusCircle, Share2, Sparkles, Trophy, Lock, Unlock, Trash2, Pencil } from 'lucide-react';
import { PaymentProofImage } from '../components/PaymentProofImage';
import { MatchScoreModal } from '../components/MatchScoreModal';
import { generateBalancedTeams, normalizePlayer, getPlayerEffectiveRating } from '../utils/ratingEngine';
import { calculateScoresFromStats } from '../utils/scoreParser';

// --- Sortable Player Item Component ---
interface SortablePlayerProps {
  user: AppUser;
  assignedPosition?: Position;
  onPositionChange?: (uid: string, newPos: Position) => void;
  disabled?: boolean;
  onRemove?: (uid: string) => void;
  onEditGuest?: (uid: string) => void;
  isPaid?: boolean;
  paymentStatus?: 'paid' | 'pending' | 'unpaid';
  isCashPending?: boolean;
  onTogglePaid?: (uid: string) => void;
}

const SortablePlayer: React.FC<SortablePlayerProps> = ({ user, assignedPosition, onPositionChange, disabled, onRemove, onEditGuest, paymentStatus, isCashPending }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: user.uid, disabled });
  const norm = normalizePlayer(user);
  const effectiveInfo = assignedPosition ? getPlayerEffectiveRating(norm, assignedPosition) : null;
  
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 100 : 1,
    opacity: isDragging ? 0.5 : 1,
  };

  const getPosBadgeColor = (pos: Position) => {
    switch (pos) {
      case 'GK': return 'bg-purple-100 text-purple-800 border-purple-200';
      case 'DEF': return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'MID': return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      case 'FWD':
      case 'ST': return 'bg-amber-100 text-amber-800 border-amber-200';
      default: return 'bg-gray-100 text-gray-700 border-gray-200';
    }
  };

  return (
    <div 
      ref={setNodeRef} 
      style={style} 
      className={`bg-white px-3 py-2 rounded-xl border shadow-xs h-[64px] flex justify-between items-center transition-all ${isDragging ? 'border-emerald-500 ring-2 ring-emerald-200' : 'border-gray-200 hover:border-emerald-300'}`}
    >
      <div 
        {...attributes} 
        {...listeners}
        className="flex-grow min-w-0 cursor-grab active:cursor-grabbing mr-2 flex flex-col justify-center h-full"
      >
        <div className="font-bold text-gray-900 text-sm flex items-center gap-1.5 truncate">
          {assignedPosition && onPositionChange && !disabled ? (
            <select
              value={assignedPosition}
              onChange={(e) => onPositionChange(user.uid, e.target.value as Position)}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className={`px-1 py-0.5 rounded text-[10px] font-black border uppercase tracking-wider shrink-0 cursor-pointer focus:outline-none focus:ring-1 focus:ring-emerald-500 shadow-2xs transition hover:brightness-95 ${getPosBadgeColor(assignedPosition)}`}
              title="Click to change player position"
            >
              <option value="GK">GK</option>
              <option value="DEF">DEF</option>
              <option value="MID">MID</option>
              <option value="FWD">FWD</option>
              <option value="ST">ST</option>
            </select>
          ) : assignedPosition ? (
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-black border uppercase tracking-wider shrink-0 ${getPosBadgeColor(assignedPosition)}`}>
              {assignedPosition}
            </span>
          ) : null}
          <span className="truncate">{user.name}</span>
          {norm.happyAnywhere && (
            <span className="text-[9px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-1 rounded font-semibold shrink-0">
              Flex
            </span>
          )}
        </div>
        
        {assignedPosition ? (
          <div className="text-[11px] text-gray-600 mt-0.5 flex items-center gap-1.5 whitespace-nowrap overflow-hidden">
            <span className="font-mono">
              Rating: <b className="text-gray-900 font-bold">{effectiveInfo?.effectiveRating}</b>
            </span>
            <span className="text-gray-400 text-[10px]">
              ({effectiveInfo?.rawRating} × {effectiveInfo?.multiplier})
            </span>
            <span className="text-gray-400 text-[10px] ml-auto shrink-0">
              Nat: <span className="font-bold text-gray-600">{norm.primaryPosition}</span>
            </span>
          </div>
        ) : (
          <div className="text-[10px] text-gray-500 mt-0.5 flex items-center gap-1.5 whitespace-nowrap overflow-hidden">
            <span className="font-bold text-emerald-700">
              Pos: {user.uid.startsWith('guest:') && norm.happyAnywhere ? 'ANY (Flex)' : `${norm.primaryPosition}${norm.secondaryPosition ? `/${norm.secondaryPosition}` : ''}`}
            </span>
            <span className="text-gray-300">|</span>
            <span className="font-mono text-gray-600">D:{norm.calculated.def} M:{norm.calculated.mid} F:{norm.calculated.fwd}</span>
          </div>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {paymentStatus && (
          <span 
            className={`px-2 py-0.5 rounded text-[10px] font-black border uppercase ${
              paymentStatus === 'paid'
                ? 'bg-emerald-100 text-emerald-700 border-emerald-200' 
                : paymentStatus === 'pending'
                ? 'bg-amber-100 text-amber-700 border-amber-200'
                : 'bg-red-50 text-red-600 border-red-200'
            }`}
          >
            {paymentStatus === 'paid' ? '✓ PAID' : paymentStatus === 'pending' ? (isCashPending ? '⌛ CASH' : '⌛ PENDING') : 'UNPAID'}
          </span>
        )}
        {!disabled && onEditGuest && user.uid.startsWith('guest:') && (
          <button
            onClick={() => onEditGuest(user.uid)}
            className="p-1 text-gray-500 hover:text-emerald-700 hover:bg-emerald-50 rounded"
            title="Edit guest rating & position"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
        {!disabled && onRemove && (
          <button onClick={() => onRemove(user.uid)} className="p-1 text-red-500 hover:bg-red-50 rounded" title="Remove from Match">
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
};

// --- Droppable Container Component ---
import { useDroppable } from '@dnd-kit/core';

interface DroppableContainerProps {
  id: string;
  items: string[];
  children: React.ReactNode;
}

const DroppableContainer: React.FC<DroppableContainerProps> = ({ id, items, children }) => {
  const { setNodeRef } = useDroppable({ id });
  
  return (
    <SortableContext items={items} strategy={verticalListSortingStrategy}>
      <div ref={setNodeRef} className="flex-grow flex flex-col gap-2 min-h-[420px]">
        {children}
      </div>
    </SortableContext>
  );
};


// --- Main Page Component ---
export const ManageMatch: React.FC = () => {
  const { matchId } = useParams<{ matchId: string }>();
  const navigate = useNavigate();
  
  const [match, setMatch] = useState<Match | null>(null);
  const [players, setPlayers] = useState<Record<string, AppUser>>({});
  
  // DND State (Arrays of UIDs)
  const [unassigned, setUnassigned] = useState<string[]>([]);
  const [teamRed, setTeamRed] = useState<string[]>([]);
  const [teamWhite, setTeamWhite] = useState<string[]>([]);

  // Custom / Assigned Positions State
  const [assignedPositions, setAssignedPositions] = useState<Record<string, Position>>({});
  const [autoBalanceScore, setAutoBalanceScore] = useState<number | null>(null);

  const teamRedPositions = useMemo(() => {
    const res: Record<string, Position> = {};
    teamRed.forEach(uid => {
      res[uid] = assignedPositions[uid] || (players[uid] ? normalizePlayer(players[uid]).primaryPosition : 'MID');
    });
    return res;
  }, [teamRed, assignedPositions, players]);

  const teamWhitePositions = useMemo(() => {
    const res: Record<string, Position> = {};
    teamWhite.forEach(uid => {
      res[uid] = assignedPositions[uid] || (players[uid] ? normalizePlayer(players[uid]).primaryPosition : 'MID');
    });
    return res;
  }, [teamWhite, assignedPositions, players]);

  const teamRedStrength = useMemo(() => {
    if (teamRed.length === 0) return null;
    let total = 0;
    teamRed.forEach(uid => {
      const p = players[uid];
      if (p) {
        const norm = normalizePlayer(p);
        const pos = teamRedPositions[uid];
        total += getPlayerEffectiveRating(norm, pos).effectiveRating;
      }
    });
    return Math.round(total * 10) / 10;
  }, [teamRed, teamRedPositions, players]);

  const teamWhiteStrength = useMemo(() => {
    if (teamWhite.length === 0) return null;
    let total = 0;
    teamWhite.forEach(uid => {
      const p = players[uid];
      if (p) {
        const norm = normalizePlayer(p);
        const pos = teamWhitePositions[uid];
        total += getPlayerEffectiveRating(norm, pos).effectiveRating;
      }
    });
    return Math.round(total * 10) / 10;
  }, [teamWhite, teamWhitePositions, players]);

  const splitScore = useMemo(() => {
    if (teamRedStrength === null || teamWhiteStrength === null) return null;
    if (autoBalanceScore !== null) return autoBalanceScore;
    return Math.round(Math.abs(teamRedStrength - teamWhiteStrength) * 10) / 10;
  }, [teamRedStrength, teamWhiteStrength, autoBalanceScore]);

  const handlePositionChange = (uid: string, newPosition: Position) => {
    setAssignedPositions(prev => ({
      ...prev,
      [uid]: newPosition
    }));
    setAutoBalanceScore(null);
  };
  
  const [showScoreModal, setShowScoreModal] = useState(false);
  const [isManualUnlocked, setIsManualUnlocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [guestName, setGuestName] = useState('');
  const [guestRating, setGuestRating] = useState<string>('5');
  const [guestPosition, setGuestPosition] = useState<Position | 'ANY'>('MID');
  const [editingGuestUid, setEditingGuestUid] = useState<string | null>(null);
  const [editGuestRating, setEditGuestRating] = useState<string>('5');
  const [editGuestPosition, setEditGuestPosition] = useState<Position | 'ANY'>('MID');
  const [savingGuest, setSavingGuest] = useState(false);

  const openEditGuestModal = (uid: string) => {
    const details = match?.guestDetails?.[uid];
    const currentRating =
      typeof details?.rating === 'number' && Number.isFinite(details.rating)
        ? Math.min(10, Math.max(1, details.rating))
        : 5;
    setEditingGuestUid(uid);
    setEditGuestRating(String(currentRating));
    setEditGuestPosition(details?.happyAnywhere ? 'ANY' : (details?.position || 'MID'));
  };

  const handleSaveGuestEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGuestUid || !matchId || !match) return;
    setSavingGuest(true);
    try {
      const parsedRating = Number(editGuestRating);
      const safeRating = Number.isFinite(parsedRating)
        ? Math.round(Math.min(10, Math.max(1, parsedRating)) * 2) / 2
        : 5;
      const isFlex = editGuestPosition === 'ANY';
      const resolvedPosition: Position = isFlex ? 'MID' : editGuestPosition;

      const newGuestDetails = {
        ...(match.guestDetails || {}),
        [editingGuestUid]: {
          rating: safeRating,
          position: resolvedPosition,
          happyAnywhere: isFlex,
        }
      };

      await updateDoc(doc(db, 'matches', matchId), { guestDetails: newGuestDetails });
      setAutoBalanceScore(null);
      setEditingGuestUid(null);
    } catch (err) {
      console.error(err);
      alert('Failed to update guest details.');
    } finally {
      setSavingGuest(false);
    }
  };

  const handleSaveScoreAndStats = async (data: {
    scoreRed: number;
    scoreWhite: number;
    playerStats: Record<string, PlayerMatchStats>;
    markCompleted?: boolean;
  }) => {
    if (!matchId) return;
    const updatePayload: any = {
      scoreRed: data.scoreRed,
      scoreWhite: data.scoreWhite,
      playerStats: data.playerStats,
    };
    if (data.markCompleted) {
      updatePayload.status = 'completed';
    }
    await updateDoc(doc(db, 'matches', matchId), updatePayload);
  };

  const handleClearScore = async () => {
    if (!matchId) return;
    if (!window.confirm("Are you sure you want to clear/unpublish the recorded score and player stats?")) {
      return;
    }
    setSaving(true);
    try {
      const updatePayload: any = {
        scoreRed: deleteField(),
        scoreWhite: deleteField(),
        playerStats: deleteField(),
      };
      if (match?.status === 'completed') {
        updatePayload.status = 'published';
      }
      await updateDoc(doc(db, 'matches', matchId), updatePayload);
      alert("Match score and player stats cleared successfully.");
    } catch (err) {
      console.error('Failed to clear score:', err);
      alert("Failed to clear score.");
    } finally {
      setSaving(false);
    }
  };
  
  const [allApprovedUsers, setAllApprovedUsers] = useState<AppUser[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);


  const handleAddGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guestName.trim() || !matchId || !match) return;
    
    // Roster full check
    const maxPlayers = match.maxPlayers || 12;
    if (match.roster.length >= maxPlayers) {
      alert(`Roster is full (${maxPlayers} players). Remove someone before adding a guest.`);
      return;
    }

    try {
      const parsedRating = Number(guestRating);
      const safeRating = Number.isFinite(parsedRating)
        ? Math.round(Math.min(10, Math.max(1, parsedRating)) * 2) / 2
        : 5;
      const isFlex = guestPosition === 'ANY';
      const resolvedPosition: Position = isFlex ? 'MID' : guestPosition;

      const guestUid = `guest:${guestName.trim()}:${Date.now()}`;
      const newRoster = [...match.roster, guestUid];
      const newGuestDetails = {
        ...(match.guestDetails || {}),
        [guestUid]: {
          rating: safeRating,
          position: resolvedPosition,
          happyAnywhere: isFlex,
        }
      };
      await updateDoc(doc(db, 'matches', matchId), {
        roster: newRoster,
        guestDetails: newGuestDetails
      });
      
      setGuestName('');
      setGuestRating('5');
      setGuestPosition('MID');
    } catch (err) {
      console.error(err);
      alert('Failed to add guest.');
    }
  };

  const handleAddApprovedPlayer = async (uid: string) => {
    if (!matchId || !match) return;
    const maxPlayers = match.maxPlayers || 12;
    if (match.roster.length >= maxPlayers) {
      alert(`Roster is full (${maxPlayers} players). Remove someone before adding a player.`);
      return;
    }
    if (match.roster.includes(uid) || match.waitlist.includes(uid)) {
      alert('Player is already in the match or waitlist.');
      return;
    }
    try {
      const newRoster = [...match.roster, uid];
      await updateDoc(doc(db, 'matches', matchId), { roster: newRoster });
      
      setSearchQuery('');
    } catch (err) {
      console.error(err);
      alert('Failed to add player.');
    }
  };

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const dndInitialized = React.useRef(false);

  // Fetch Match Data
  useEffect(() => {
    if (!matchId) return;
    const unsubscribe = onSnapshot(doc(db, 'matches', matchId), async (docSnap) => {
      if (docSnap.exists()) {
        const m = { id: docSnap.id, ...docSnap.data() } as Match;
        setMatch(m);
        
        // Load the users that are in the roster and waitlist
        const allUids = [...m.roster, ...m.waitlist];
        if (allUids.length > 0) {
          const userMap: Record<string, AppUser> = {};
          
          const realUids = allUids.filter(uid => !uid.startsWith('guest:'));
          const guestUids = allUids.filter(uid => uid.startsWith('guest:'));
          
          // Inject guests seamlessly into local state
          guestUids.forEach(uid => {
            const guestName = uid.split(':')[1];
            const details = m.guestDetails?.[uid];
            const rating =
              typeof details?.rating === 'number' && Number.isFinite(details.rating)
                ? Math.min(10, Math.max(1, details.rating))
                : 5;
            const primaryPosition: Position = details?.position || 'MID';
            const happyAnywhere = Boolean(details?.happyAnywhere);
            userMap[uid] = {
              uid: uid,
              name: guestName + ' (Guest)',
              email: 'guest@temp.com',
              phone: 'N/A',
              createdAt: Date.now(),
              role: 'player',
              tier: 2,
              primaryPosition,
              happyAnywhere,
              pace: rating,
              stamina: rating,
              dribbling: rating,
              passing: rating,
              finishing: rating,
              defending: rating,
              gameIQ: rating,
              gkRating: primaryPosition === 'GK' || happyAnywhere ? rating : null,
            } as AppUser;
          });
          
          // Firebase in queries limit is 10, chunk it
          const chunkSize = 10;
          for (let i = 0; i < realUids.length; i += chunkSize) {
            const chunk = realUids.slice(i, i + chunkSize);
            if (chunk.length > 0) {
              const q = query(collection(db, 'users'), where('uid', 'in', chunk));
              const usersSnap = await getDocs(q);
              usersSnap.forEach(u => {
                userMap[u.id] = u.data() as AppUser;
              });
            }
          }
          
          setPlayers(userMap);
          
          // Populate DND states and saved positions ONLY on first load
          if (!dndInitialized.current) {
            if (m.teamRedPositions || m.teamWhitePositions) {
              setAssignedPositions({
                ...(m.teamRedPositions || {}),
                ...(m.teamWhitePositions || {})
              });
            }
            if (m.splitScore !== undefined && m.splitScore !== null) {
              setAutoBalanceScore(m.splitScore);
            }
            if (m.teamRed.length > 0 || m.teamWhite.length > 0) {
              setTeamRed(m.teamRed);
              setTeamWhite(m.teamWhite);
              const assigned = new Set([...m.teamRed, ...m.teamWhite]);
              setUnassigned(m.roster.filter(uid => !assigned.has(uid)));
            } else {
              setUnassigned(m.roster);
            }
            dndInitialized.current = true;
          }
        } else {
          if (!dndInitialized.current) {
            setUnassigned([]);
            dndInitialized.current = true;
          }
        }
      }
    });
    return () => unsubscribe();
  }, [matchId]);

  // Synchronize dynamic roster additions (e.g. if someone RSVPs while admin is editing)
  useEffect(() => {
    if (!match || !dndInitialized.current) return;
    
    const currentlyTracked = new Set([...unassigned, ...teamRed, ...teamWhite]);
    const missingPlayers = match.roster.filter(uid => !currentlyTracked.has(uid));
    
    if (missingPlayers.length > 0) {
      setUnassigned(prev => [...prev, ...missingPlayers]);
    }
  }, [match?.roster, unassigned, teamRed, teamWhite]);

  // Fetch all approved users for the dropdown
  useEffect(() => {
    const q = query(collection(db, 'users'), where('role', '!=', 'pending'));
    const unsub = onSnapshot(q, (snap) => {
      const users: AppUser[] = [];
      snap.forEach(d => users.push(d.data() as AppUser));
      setAllApprovedUsers(users);
    });
    return () => unsub();
  }, []);

  const handleDragStart = (event: any) => {
    setActiveId(event.active.id);
  };

  const findContainer = (id: string) => {
    if (id === 'unassigned' || unassigned.includes(id)) return 'unassigned';
    if (id === 'teamRed' || teamRed.includes(id)) return 'teamRed';
    if (id === 'teamWhite' || teamWhite.includes(id)) return 'teamWhite';
    return null;
  };

  const handleDragOver = (event: any) => {
    const { active, over } = event;
    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    const activeContainer = findContainer(activeId);
    const overContainer = findContainer(overId);

    if (!activeContainer || !overContainer || activeContainer === overContainer) {
      return;
    }

    const moveItem = (sourceId: string, destId: string) => {
      if (activeContainer === 'unassigned') setUnassigned(prev => prev.filter(id => id !== sourceId));
      if (activeContainer === 'teamRed') setTeamRed(prev => prev.filter(id => id !== sourceId));
      if (activeContainer === 'teamWhite') setTeamWhite(prev => prev.filter(id => id !== sourceId));

      const insertInto = (arr: string[]) => {
        const overIndex = arr.indexOf(destId);
        const newArr = [...arr];
        if (overIndex >= 0) {
          newArr.splice(overIndex, 0, sourceId);
        } else {
          newArr.push(sourceId);
        }
        return newArr;
      };

      if (overContainer === 'unassigned') setUnassigned(prev => insertInto(prev));
      if (overContainer === 'teamRed') setTeamRed(prev => insertInto(prev));
      if (overContainer === 'teamWhite') setTeamWhite(prev => insertInto(prev));

      setAutoBalanceScore(null);

      if ((overContainer === 'teamRed' || overContainer === 'teamWhite') && !assignedPositions[sourceId]) {
        const naturalPos = players[sourceId] ? normalizePlayer(players[sourceId]).primaryPosition : 'MID';
        setAssignedPositions(prev => ({
          ...prev,
          [sourceId]: prev[sourceId] || naturalPos
        }));
      }
    };

    moveItem(activeId, overId);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveId(null);
    const { active, over } = event;
    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    const activeContainer = findContainer(activeId);
    const overContainer = findContainer(overId);

    if (!activeContainer || !overContainer) return;

    if (activeContainer === overContainer) {
      if (activeContainer === 'unassigned') {
        setUnassigned((items) => arrayMove(items, items.indexOf(activeId), items.indexOf(overId)));
      } else if (activeContainer === 'teamRed') {
        setTeamRed((items) => arrayMove(items, items.indexOf(activeId), items.indexOf(overId)));
      } else if (activeContainer === 'teamWhite') {
        setTeamWhite((items) => arrayMove(items, items.indexOf(activeId), items.indexOf(overId)));
      }
    }
  };

  const handleReset = () => {
    if (!match) return;
    setTeamRed([]);
    setTeamWhite([]);
    setUnassigned([...match.roster]); // Bring everyone back to unassigned
    setAssignedPositions({});
    setAutoBalanceScore(null);
  };

  const handleAutoGenerate = () => {
    if (!match) return;

    // Gather all players from all pools
    const allPlayers = [...unassigned, ...teamRed, ...teamWhite];

    if (allPlayers.length < 2) {
      alert('Need at least 2 players to generate teams.');
      return;
    }

    const balanced = generateBalancedTeams(allPlayers, players);
    if (!balanced) {
      alert('Could not balance teams. Check that players are in the match roster.');
      return;
    }

    setTeamRed(balanced.teamRed);
    setTeamWhite(balanced.teamWhite);
    setUnassigned([]);
    setAssignedPositions({
      ...balanced.redPositions,
      ...balanced.whitePositions
    });
    setAutoBalanceScore(balanced.splitScore);
  };

  const handleSave = async () => {
    if (!matchId || !match) return;
    setSaving(true);
    try {
      const updateData: any = {
        teamRed,
        teamWhite,
        teamRedPositions,
        teamWhitePositions,
        teamRedStrength,
        teamWhiteStrength,
        splitScore,
      };

      // Only alter status if not already published or completed
      if (match.status !== 'published' && match.status !== 'completed') {
        updateData.status = teamRed.length > 0 || teamWhite.length > 0 ? 'teams_generated' : 'active';
      }

      // If scores were already recorded, automatically recalculate scores for the newly saved teams!
      if (match.playerStats && match.scoreRed !== undefined) {
        const recalculated = calculateScoresFromStats(match.playerStats, teamRed, teamWhite);
        updateData.scoreRed = recalculated.scoreRed;
        updateData.scoreWhite = recalculated.scoreWhite;
      }

      await updateDoc(doc(db, 'matches', matchId), updateData);
      alert('Teams saved successfully!' + (match.scoreRed !== undefined ? ' Scores auto-recalculated for updated team assignments.' : ''));
    } catch (err) {
      console.error(err);
      alert('Failed to save teams.');
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!matchId || !match) return;

    // Handle unpublishing or reopening if already completed or published
    if (match.status === 'completed' || match.status === 'published') {
      setSaving(true);
      try {
        const nextStatus = match.status === 'completed' ? 'published' : 'teams_generated';
        await updateDoc(doc(db, 'matches', matchId), {
          status: nextStatus
        });
        alert(match.status === 'completed' ? 'Match re-opened as Published. Roster is now unlocked!' : 'Match unpublished (returned to draft).');
      } catch (err) {
        console.error(err);
        alert('Failed to update match status.');
      } finally {
        setSaving(false);
      }
      return;
    }

    const maxPlayers = match.maxPlayers || 12;
    if (match.roster.length < maxPlayers) {
      alert(`You cannot publish the match until the roster is full (${match.roster.length}/${maxPlayers} players).`);
      return;
    }

    if (unassigned.length > 0) {
      if (!window.confirm("There are still players in the Roster Pool. Are you sure you want to publish the match?")) {
        return;
      }
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, 'matches', matchId), {
        teamRed,
        teamWhite,
        status: 'published'
      });
      alert('Match Published! Players can now see the teams.');
    } catch (err) {
      console.error(err);
      alert('Failed to publish match.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveFromRoster = async (uid: string) => {
    if (!match || !matchId) return;
    if (!window.confirm(`Are you sure you want to remove this player from the roster?`)) return;
    try {
      const newRoster = match.roster.filter(id => id !== uid);
      
      const newPayments = { ...match.payments };
      if (newPayments[uid]) {
        delete newPayments[uid];
      }

      const updatePayload: Record<string, any> = {
        roster: newRoster,
        payments: newPayments
      };
      if (match.guestDetails?.[uid]) {
        const newGuestDetails = { ...match.guestDetails };
        delete newGuestDetails[uid];
        updatePayload.guestDetails = newGuestDetails;
      }
      
      await updateDoc(doc(db, 'matches', matchId), updatePayload);
      
      setUnassigned(prev => prev.filter(id => id !== uid));
      setTeamRed(prev => prev.filter(id => id !== uid));
      setTeamWhite(prev => prev.filter(id => id !== uid));
      
      // Delete the screenshot from Firestore only if one was stored
      if (match.payments?.[uid]?.screenshotUrl === 'firestore_stored') {
        await deleteDoc(doc(db, 'payment_proofs', `${matchId}_${uid}`));
      }
    } catch (err) {
      console.error(err);
      alert('Failed to remove player.');
    }
  };

  const handlePromoteFromWaitlist = async (uid: string) => {
    if (!match || !matchId) return;
    const maxPlayers = match.maxPlayers || 12;
    if (match.roster.length >= maxPlayers) {
      alert(`Roster is full (${maxPlayers} players). Remove someone before promoting.`);
      return;
    }
    try {
      const newWaitlist = match.waitlist.filter(id => id !== uid);
      const newRoster = [...match.roster, uid];
      await updateDoc(doc(db, 'matches', matchId), { roster: newRoster, waitlist: newWaitlist });
      setUnassigned(prev => [...prev, uid]);
    } catch (err) {
      console.error(err);
      alert('Failed to promote player.');
    }
  };

  const handleTogglePaid = async (uid: string) => {
    if (!match || !matchId) return;
    try {
      const currentStatus = getPaymentStatus(uid);
      const paidPlayers = match.paidPlayers || [];
      let newPaid = [...paidPlayers];
      let newPayments = { ...match.payments };
      
      if (currentStatus === 'paid') {
        // Force to unpaid: remove from paidPlayers AND remove from payments map
        newPaid = newPaid.filter(id => id !== uid);
        delete newPayments[uid];
      } else {
        // Force to paid: add to paidPlayers (which overrides everything else)
        if (!newPaid.includes(uid)) {
          newPaid.push(uid);
        }
      }
      
      await updateDoc(doc(db, 'matches', matchId), { 
        paidPlayers: newPaid,
        payments: newPayments
      });
    } catch (err) {
      console.error(err);
      alert('Failed to update payment status.');
    }
  };

  const handleVerifyPayment = async (uid: string) => {
    if (!match || !matchId) return;
    try {
      const currentPayments = match.payments || {};
      const newPayments = {
        ...currentPayments,
        [uid]: { ...currentPayments[uid], verified: true }
      };
      await updateDoc(doc(db, 'matches', matchId), { payments: newPayments });
    } catch (err) {
      console.error(err);
      alert('Failed to verify payment.');
    }
  };

  const handleRejectPayment = async (uid: string) => {
    if (!match || !matchId) return;
    if (!window.confirm("Reject payment and kick player from roster?")) return;
    try {
      const newRoster = match.roster.filter(id => id !== uid);
      const newPayments = { ...match.payments };
      delete newPayments[uid];
      
      setUnassigned(prev => prev.filter(id => id !== uid));
      setTeamRed(prev => prev.filter(id => id !== uid));
      setTeamWhite(prev => prev.filter(id => id !== uid));
      
      await updateDoc(doc(db, 'matches', matchId), { roster: newRoster, payments: newPayments });
      
      // Delete the screenshot from Firestore only if one was stored
      if (match.payments?.[uid]?.screenshotUrl === 'firestore_stored') {
        await deleteDoc(doc(db, 'payment_proofs', `${matchId}_${uid}`));
      }
    } catch (err) {
      console.error(err);
      alert('Failed to reject payment.');
    }
  };

  const handleShareTeams = () => {
    if (!match) return;

    const [h, min] = match.time.split(':');
    const hours = parseInt(h, 10);
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const hrs12 = hours % 12 || 12;
    const timeAMPM = `${hrs12}:${min} ${ampm}`;
    const d = new Date(match.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

    const getPlayerLine = (uid: string) => {
      const name = uid.startsWith('guest:') ? uid.split(':')[1] : (players[uid]?.name || 'Unknown');
      const pos = teamRedPositions[uid] || teamWhitePositions[uid];
      return pos ? `• [${pos}] ${name}` : `• ${name}`;
    };
    
    let redNames = teamRed.map(getPlayerLine);
    let whiteNames = teamWhite.map(getPlayerLine);

    const redHeader = `🔴 *TEAM RED*`;
    const whiteHeader = `⚪ *TEAM WHITE*`;
    
    const text = `🔥 *Match Teams are SET!* 🔥\n\n📅 ${d}  |  ⏰ ${timeAMPM}\n📍 ${match.venue}\n🗺️ Map: ${match.mapsLink}\n\n${redHeader}\n${redNames.join('\n')}\n\n${whiteHeader}\n${whiteNames.join('\n')}\n\nSee you on the pitch! ⚽`;

    navigator.clipboard.writeText(text).then(() => {
      alert("Teams copied to clipboard! Paste this into your WhatsApp group.");
    }).catch(err => {
      console.error("Could not copy text: ", err);
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
    });
  };

  if (!match) return <div className="p-8 text-center">Loading match...</div>;

  const activeUser = activeId ? players[activeId] : null;
  const activeNorm = activeUser ? normalizePlayer(activeUser) : null;
  const isLocked = !isManualUnlocked && (match.status === 'published' || match.status === 'completed');
  const isPublished = match.status === 'published';
  const isCompleted = match.status === 'completed';
  const maxPlayers = match.maxPlayers || 12;
  const getPaymentStatus = (uid: string) => {
    if (match.paidPlayers?.includes(uid)) return 'paid';
    const payment = match.payments?.[uid];
    if (payment) {
      return payment.verified ? 'paid' : 'pending';
    }
    return 'unpaid';
  };

  const paidCount = match.roster.filter(uid => getPaymentStatus(uid) === 'paid').length;
  const pendingCount = match.roster.filter(uid => getPaymentStatus(uid) === 'pending').length;

  const canPublish = match.roster.length >= maxPlayers;

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <Navbar />
      
      <main className="flex-grow max-w-screen-2xl w-full mx-auto p-4 sm:p-6 lg:p-8">
        <div className="flex flex-col sm:flex-row items-center justify-between mb-6 gap-4">
          <button onClick={() => navigate('/admin')} className="flex items-center text-gray-600 hover:text-gray-900 font-medium self-start sm:self-auto">
            <ArrowLeft className="w-5 h-5 mr-1" /> Back to Dashboard
          </button>
          
          <div className="flex flex-wrap gap-2 w-full sm:w-auto">
            {(isPublished || isCompleted) && (
              <button
                onClick={() => setIsManualUnlocked(prev => !prev)}
                className={`flex-1 sm:flex-none px-3.5 py-2 rounded-lg font-bold flex items-center justify-center gap-1.5 shadow-sm transition ${
                  isManualUnlocked
                    ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                    : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                }`}
                title={isManualUnlocked ? "Lock roster edits" : "Unlock roster to adjust teams on ground"}
              >
                {isManualUnlocked ? <Unlock className="w-4 h-4 text-amber-600" /> : <Lock className="w-4 h-4" />}
                {isManualUnlocked ? 'Roster Unlocked' : 'Unlock Teams'}
              </button>
            )}
            <button 
              onClick={handleReset} 
              disabled={isLocked}
              className="flex-1 sm:flex-none bg-gray-100 hover:bg-gray-200 text-gray-700 px-4 py-2 rounded-lg font-bold flex items-center justify-center shadow-sm transition disabled:opacity-50"
            >
              Reset Teams
            </button>
            <button 
              onClick={handleAutoGenerate} 
              disabled={isLocked}
              className="flex-1 sm:flex-none bg-purple-600 hover:bg-purple-700 text-white px-4 py-2 rounded-lg font-bold flex items-center justify-center gap-2 shadow-sm transition disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" /> Auto Balance
            </button>
            <button 
              onClick={handleSave} 
              disabled={saving || isLocked}
              className="flex-1 sm:flex-none bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg font-bold flex items-center justify-center gap-2 shadow-sm transition disabled:opacity-50"
            >
              <Save className="w-4 h-4" /> Save
            </button>
            <button 
              onClick={handleShareTeams} 
              disabled={!isPublished}
              className="flex-1 sm:flex-none bg-blue-100 hover:bg-blue-200 text-blue-800 px-4 py-2 rounded-lg font-bold flex items-center justify-center gap-2 shadow-sm transition disabled:opacity-50"
              title={!isPublished ? 'You must publish the match first' : 'Copy Teams to Clipboard'}
            >
              <Share2 className="w-4 h-4" /> Share Teams
            </button>
            <button 
              onClick={() => setShowScoreModal(true)} 
              className="flex-1 sm:flex-none bg-amber-500 hover:bg-amber-600 text-white px-4 py-2 rounded-lg font-bold flex items-center justify-center gap-2 shadow-sm transition"
              title="Record match score, player goals, and assists"
            >
              <Trophy className="w-4 h-4" /> {match.scoreRed !== undefined && match.scoreWhite !== undefined ? 'Edit Result' : 'Record Score'}
            </button>
            <button 
              onClick={handlePublish} 
              disabled={saving || (!isPublished && !isCompleted && !canPublish)}
              className={`flex-1 sm:flex-none px-4 py-2 rounded-lg font-bold flex items-center justify-center gap-2 shadow-sm transition disabled:opacity-50 ${
                isCompleted
                  ? 'bg-purple-600 hover:bg-purple-700 text-white'
                  : isPublished
                  ? 'bg-amber-500 hover:bg-amber-600 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-700 text-white'
              }`}
              title={!isPublished && !isCompleted && !canPublish ? 'Roster must be full to publish' : ''}
            >
              {isCompleted ? 'Re-open Match' : isPublished ? 'Unpublish Match' : 'Publish Match'}
            </button>
          </div>
        </div>

        {/* Final Score Banner if recorded */}
        {(match.scoreRed !== undefined && match.scoreWhite !== undefined) && (
          <div className="bg-gradient-to-r from-red-600 via-gray-900 to-slate-700 text-white rounded-xl p-5 mb-6 shadow-md flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-white/10 rounded-xl backdrop-blur-xs">
                <Trophy className="w-6 h-6 text-amber-400" />
              </div>
              <div>
                <span className="text-xs uppercase tracking-wider font-bold text-gray-300">Final Match Result</span>
                <div className="text-2xl sm:text-3xl font-black tracking-tight flex items-center gap-3 mt-0.5">
                  <span className="text-red-300">Team Red {match.scoreRed}</span>
                  <span className="text-gray-400 text-lg">-</span>
                  <span className="text-slate-200">{match.scoreWhite} Team White</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setShowScoreModal(true)}
                className="bg-white/15 hover:bg-white/25 text-white px-4 py-2 rounded-lg text-xs font-bold transition border border-white/20 flex items-center gap-1.5"
              >
                <Trophy className="w-3.5 h-3.5" /> Edit Score & Stats
              </button>
              <button
                onClick={handleClearScore}
                disabled={saving}
                className="bg-red-500/20 hover:bg-red-500/35 text-red-200 hover:text-white px-3 py-2 rounded-lg text-xs font-bold transition border border-red-400/30 flex items-center gap-1.5"
                title="Clear / Unpublish match score and player stats"
              >
                <Trash2 className="w-3.5 h-3.5" /> Clear Score
              </button>
            </div>
          </div>
        )}

        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mb-6 flex justify-between items-center">
          <div>
            <h2 className="text-2xl font-black text-gray-900 leading-tight">Match Roster Management</h2>
            <p className="text-gray-500 mt-1">{new Date(match.date).toDateString()} at {match.time} • {match.venue}</p>
          </div>
          <div className="text-right">
            <div className="text-3xl font-black text-emerald-600">{paidCount}<span className="text-gray-400 text-lg">/{match.roster.length}</span></div>
            <div className="text-xs font-bold text-gray-500 uppercase tracking-widest">Paid</div>
          </div>
        </div>

        {(teamRedStrength !== null && teamWhiteStrength !== null) && (
          <div className="bg-gradient-to-r from-red-50 via-white to-slate-50 border border-gray-200 rounded-xl p-4 mb-6 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
            <div className="flex items-center gap-6 text-center sm:text-left">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-red-600 block">Team Red</span>
                <span className="text-2xl font-black text-red-800">{teamRedStrength} <span className="text-xs font-normal text-red-500">strength</span></span>
              </div>
              <div className="text-gray-300 font-black text-lg">VS</div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">Team White</span>
                <span className="text-2xl font-black text-slate-800">{teamWhiteStrength} <span className="text-xs font-normal text-slate-500">strength</span></span>
              </div>
            </div>
            <div className="flex items-center gap-2.5 text-xs">
              <div className="bg-white px-3 py-1.5 rounded-lg border border-gray-200 shadow-2xs font-sans">
                <span className="text-gray-500 font-medium">Rating Diff:</span> <b className="text-gray-900 font-mono font-bold">{Math.round(Math.abs(teamRedStrength - teamWhiteStrength) * 10) / 10}</b>
              </div>
              {splitScore !== null && (
                <div className="bg-purple-100 text-purple-900 px-3 py-1.5 rounded-lg border border-purple-200 font-bold font-sans">
                  Split Score: <span className="font-mono">{splitScore}</span>
                </div>
              )}
            </div>
          </div>
        )}

        <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={handleDragStart} onDragOver={handleDragOver} onDragEnd={handleDragEnd}>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
            
            {/* Unassigned Pool */}
            <div className="bg-gray-100 rounded-xl p-4 border border-gray-200 flex flex-col h-full min-h-[400px]">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-gray-700 flex items-center gap-2">
                  <Users className="w-5 h-5 text-gray-500" /> Roster Pool
                </h3>
                <span className="bg-gray-200 text-gray-700 text-xs font-bold px-2 py-1 rounded-full">{unassigned.length}</span>
              </div>
              <DroppableContainer id="unassigned" items={unassigned}>
                {unassigned.map(uid => players[uid] ? (
                  <SortablePlayer
                    key={uid}
                    user={players[uid]}
                    disabled={isLocked}
                    onRemove={handleRemoveFromRoster}
                    onEditGuest={openEditGuestModal}
                    paymentStatus={getPaymentStatus(uid)}
                    isCashPending={match.payments?.[uid]?.paymentMethod === 'cash' && !match.payments?.[uid]?.verified}
                  />
                ) : null)}
                {unassigned.length === 0 && (
                  <div className="text-center text-gray-400 text-sm mt-8 border-2 border-dashed border-gray-300 rounded-lg py-8">
                    All players assigned.
                  </div>
                )}
              </DroppableContainer>
              
              {!isLocked && (
                <div className="mt-4 pt-4 border-t border-gray-200 space-y-4">
                  {/* Add Approved Player */}
                  <div>
                    <label className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2 block">Add Approved Player</label>
                    <div className="relative">
                      <input 
                        type="text" 
                        placeholder="Select or search player..." 
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        onFocus={() => setShowDropdown(true)}
                        onBlur={() => setShowDropdown(false)}
                        className="w-full text-sm border-gray-300 rounded-lg focus:ring-emerald-500 focus:border-emerald-500"
                      />
                      {showDropdown && (
                        <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                          {allApprovedUsers
                            .filter(u => u.name.toLowerCase().includes(searchQuery.toLowerCase()) && !match.roster.includes(u.uid) && !match.waitlist.includes(u.uid))
                            .map(u => (
                              <button
                                key={u.uid}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault(); // Prevent blur from firing before click
                                  handleAddApprovedPlayer(u.uid);
                                  setShowDropdown(false);
                                }}
                                className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 border-b border-gray-100 last:border-0"
                              >
                                <span className="font-bold text-gray-900">{u.name}</span>
                                <span className="text-gray-500 ml-2 text-xs">Tier {u.tier}</span>
                              </button>
                            ))
                          }
                          {allApprovedUsers.filter(u => u.name.toLowerCase().includes(searchQuery.toLowerCase()) && !match.roster.includes(u.uid) && !match.waitlist.includes(u.uid)).length === 0 && (
                            <div className="px-3 py-2 text-sm text-gray-500">No available players found.</div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Add Temporary Guest */}
                  <form onSubmit={handleAddGuest} className="space-y-2">
                    <label className="text-xs font-bold text-gray-500 uppercase tracking-wider block">Add Temporary Guest</label>
                    <input 
                      type="text" 
                      placeholder="Guest Name..." 
                      value={guestName}
                      onChange={e => setGuestName(e.target.value)}
                      className="w-full text-sm bg-white border border-gray-300 rounded-lg px-2.5 py-1.5 focus:ring-emerald-500 focus:border-emerald-500"
                    />
                    <div className="flex gap-2 items-center">
                      <div className="flex items-center gap-1.5" title="Average rating (1-10)">
                        <span className="text-[11px] font-bold text-gray-500">Rtg</span>
                        <input
                          type="number"
                          min="1"
                          max="10"
                          step="0.5"
                          value={guestRating}
                          onChange={e => setGuestRating(e.target.value)}
                          onBlur={() => {
                            const parsed = Number(guestRating);
                            if (!Number.isFinite(parsed)) {
                              setGuestRating('5');
                            } else {
                              setGuestRating(String(Math.round(Math.min(10, Math.max(1, parsed)) * 2) / 2));
                            }
                          }}
                          className="w-16 text-sm bg-white border border-gray-300 rounded-lg focus:ring-emerald-500 focus:border-emerald-500 px-2 py-1.5"
                          aria-label="Guest rating (1 to 10)"
                        />
                      </div>
                      <select
                        value={guestPosition}
                        onChange={e => setGuestPosition(e.target.value as Position | 'ANY')}
                        className="flex-grow text-sm bg-white border border-gray-300 rounded-lg focus:ring-emerald-500 focus:border-emerald-500 px-2 py-1.5"
                        aria-label="Guest preferred position"
                      >
                        <option value="MID">MID</option>
                        <option value="DEF">DEF</option>
                        <option value="FWD">FWD</option>
                        <option value="GK">GK</option>
                        <option value="ANY">Any (Flex)</option>
                      </select>
                      <button 
                        type="submit" 
                        disabled={!guestName.trim()}
                        className="bg-gray-200 hover:bg-emerald-600 hover:text-white disabled:opacity-50 text-gray-700 font-bold px-3 py-1.5 rounded-lg transition shrink-0"
                      >
                        Add
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>

            {/* Team Red */}
            <div className="bg-red-50 rounded-xl p-4 border border-red-100 flex flex-col h-full min-h-[400px]">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-bold text-red-800 flex items-center gap-2">
                    <Shield className="w-5 h-5 text-red-600" /> Team Red
                  </h3>
                  {teamRedStrength !== null && (
                    <div className="text-xs font-black text-red-700 mt-0.5">Strength: {teamRedStrength}</div>
                  )}
                </div>
                <span className="bg-red-200 text-red-800 text-xs font-bold px-2 py-1 rounded-full">{teamRed.length}</span>
              </div>
              <DroppableContainer id="teamRed" items={teamRed}>
                {teamRed.map(uid => players[uid] ? (
                  <SortablePlayer 
                    key={uid} 
                    user={players[uid]} 
                    assignedPosition={teamRedPositions[uid]}
                    onPositionChange={handlePositionChange}
                    disabled={isLocked} 
                    onRemove={handleRemoveFromRoster} 
                    onEditGuest={openEditGuestModal}
                    paymentStatus={getPaymentStatus(uid)} 
                    isCashPending={match.payments?.[uid]?.paymentMethod === 'cash' && !match.payments?.[uid]?.verified}
                  />
                ) : null)}
                {teamRed.length === 0 && (
                  <div className="text-center text-red-300 text-sm mt-8 border-2 border-dashed border-red-200 rounded-lg py-8">
                    Drag players here
                  </div>
                )}
              </DroppableContainer>
            </div>

            {/* Team White */}
            <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 flex flex-col h-full min-h-[400px]">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-bold text-slate-700 flex items-center gap-2">
                    <Shield className="w-5 h-5 text-slate-500" /> Team White
                  </h3>
                  {teamWhiteStrength !== null && (
                    <div className="text-xs font-black text-slate-600 mt-0.5">Strength: {teamWhiteStrength}</div>
                  )}
                </div>
                <span className="bg-slate-200 text-slate-700 text-xs font-bold px-2 py-1 rounded-full">{teamWhite.length}</span>
              </div>
              <DroppableContainer id="teamWhite" items={teamWhite}>
                {teamWhite.map(uid => players[uid] ? (
                  <SortablePlayer 
                    key={uid} 
                    user={players[uid]} 
                    assignedPosition={teamWhitePositions[uid]}
                    onPositionChange={handlePositionChange}
                    disabled={isLocked} 
                    onRemove={handleRemoveFromRoster} 
                    onEditGuest={openEditGuestModal}
                    paymentStatus={getPaymentStatus(uid)} 
                    isCashPending={match.payments?.[uid]?.paymentMethod === 'cash' && !match.payments?.[uid]?.verified}
                  />
                ) : null)}
                {teamWhite.length === 0 && (
                  <div className="text-center text-slate-400 text-sm mt-8 border-2 border-dashed border-slate-300 rounded-lg py-8">
                    Drag players here
                  </div>
                )}
              </DroppableContainer>
            </div>

          </div>

          {/* Waitlist Section */}
          {match.waitlist.length > 0 && (
            <div className="bg-white rounded-xl shadow-sm border border-amber-200 p-6 mb-6">
              <h3 className="text-xl font-bold text-amber-800 mb-4 flex items-center gap-2">
                Waitlist ({match.waitlist.length})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {match.waitlist.map((uid, idx) => {
                  const user = players[uid];
                  if (!user) return null;
                  const norm = normalizePlayer(user);
                  return (
                    <div key={uid} className="bg-amber-50 border border-amber-100 p-3 rounded-lg flex flex-col justify-between h-full">
                      <div>
                        <div className="flex justify-between items-start mb-2">
                          <span className="font-bold text-amber-900">{idx + 1}. {user.name}</span>
                        </div>
                        <div className="text-[10px] font-bold text-amber-800 mb-0.5">
                          [{norm.primaryPosition}{norm.secondaryPosition ? `, ${norm.secondaryPosition}` : ''}]
                        </div>
                        <div className="text-[10px] font-mono text-amber-700 mb-3">Tier {user.tier} | D:{norm.calculated.def} M:{norm.calculated.mid} F:{norm.calculated.fwd}{norm.attributes.gkRating != null ? ` GK:${norm.attributes.gkRating}` : ''}</div>
                      </div>
                      <button 
                        onClick={() => handlePromoteFromWaitlist(uid)}
                        disabled={isPublished}
                        className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold py-2 rounded flex justify-center items-center gap-1 transition"
                      >
                        <PlusCircle className="w-3 h-3" /> Promote to Roster
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Payment Verification Dashboard */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mb-6">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                Payments Dashboard
                {match.paymentsSettled && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-black uppercase bg-emerald-600 text-white shadow-xs">
                    ALL PAID
                  </span>
                )}
              </h3>
              <div className="flex gap-4">
                <div className="text-sm font-bold text-gray-500 bg-gray-50 px-3 py-1 rounded-lg border border-gray-200">
                  Paid: <span className="text-emerald-600">{paidCount}</span>
                </div>
                <div className="text-sm font-bold text-gray-500 bg-gray-50 px-3 py-1 rounded-lg border border-gray-200">
                  Pending: <span className="text-amber-600">{pendingCount}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* Screenshots & Pending Cash */}
              <div>
                <h4 className="font-bold text-gray-700 uppercase tracking-wider text-xs mb-3">Pending Payment Verifications</h4>
                <div className="space-y-3">
                  {match.roster.filter(uid => !match.paidPlayers?.includes(uid) && match.payments?.[uid] && !match.payments[uid].verified).map(uid => {
                    const payment = match.payments![uid];
                    const isCash = payment.paymentMethod === 'cash' || !payment.screenshotUrl;
                    return (
                    <div key={uid} className="flex gap-4 p-3 bg-gray-50 border border-gray-200 rounded-xl items-start">
                      {isCash ? (
                        <div className="w-16 h-16 rounded-lg bg-amber-100 border border-amber-200 flex flex-col items-center justify-center shrink-0 text-amber-800">
                          <span className="text-[10px] font-black uppercase">CASH</span>
                          <span className="text-[9px] font-semibold">Pending</span>
                        </div>
                      ) : (
                        <PaymentProofImage 
                          matchId={match.id} 
                          userId={uid} 
                          legacyUrl={payment.screenshotUrl === "firestore_stored" ? undefined : payment.screenshotUrl} 
                        />
                      )}
                      <div className="flex-grow">
                        <div className="font-bold text-gray-900 mb-1 flex items-center gap-2">
                          <span>{players[uid]?.name || uid}</span>
                          {payment.paymentMethod === 'cash' && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-200 uppercase">
                              Cash
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-gray-500 mb-3">
                          {payment.paymentMethod === 'cash' ? 'Joined (Pay Cash Later): ' : 'Uploaded: '}
                          {new Date(payment.uploadedAt).toLocaleString()}
                        </div>
                        <div className="flex gap-2">
                          <button onClick={() => handleVerifyPayment(uid)} className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-1.5 rounded text-xs transition">
                            {payment.paymentMethod === 'cash' ? 'Mark Cash Paid' : 'Verify (Approve)'}
                          </button>
                          <button onClick={() => handleRejectPayment(uid)} className="flex-1 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 font-bold py-1.5 rounded text-xs transition">Reject & Kick</button>
                        </div>
                      </div>
                    </div>
                  );})}
                  {match.roster.filter(uid => !match.paidPlayers?.includes(uid) && match.payments?.[uid] && !match.payments[uid].verified).length === 0 && (
                    <p className="text-sm text-gray-500 italic">No pending verifications.</p>
                  )}
                </div>
              </div>

              {/* Manual Override (Tier 1 & Cash) */}
              <div>
                <h4 className="font-bold text-gray-700 uppercase tracking-wider text-xs mb-3">Manual Payment Control</h4>
                <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm max-h-96 overflow-y-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-gray-50 text-xs font-bold text-gray-500 uppercase">
                      <tr>
                        <th className="px-4 py-2 border-b">Player</th>
                        <th className="px-4 py-2 border-b text-center">Proof</th>
                        <th className="px-4 py-2 border-b text-center">Status</th>
                        <th className="px-4 py-2 border-b text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {match.roster.map(uid => {
                        const status = getPaymentStatus(uid);
                        const payment = match.payments?.[uid];
                        const isCash = payment?.paymentMethod === 'cash';
                        return (
                          <tr key={uid}>
                            <td className="px-4 py-3 font-medium text-gray-900">
                              {players[uid]?.name || uid}
                            </td>
                            <td className="px-4 py-3 text-center">
                              {payment?.screenshotUrl ? (
                                <PaymentProofImage 
                                  matchId={match.id} 
                                  userId={uid} 
                                  small 
                                  legacyUrl={payment.screenshotUrl === "firestore_stored" ? undefined : payment.screenshotUrl}
                                />
                              ) : isCash ? (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-200 uppercase">
                                  Cash
                                </span>
                              ) : (
                                <span className="text-gray-300">-</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-black border uppercase ${
                                status === 'paid' ? 'bg-emerald-100 text-emerald-700 border-emerald-200' : 
                                status === 'pending' ? 'bg-amber-100 text-amber-700 border-amber-200' : 'bg-red-50 text-red-600 border-red-200'
                              }`}>
                                {status === 'pending' && isCash ? 'cash pending' : status}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button 
                                onClick={() => handleTogglePaid(uid)}
                                className="text-xs font-bold px-3 py-1 bg-gray-100 hover:bg-gray-200 rounded text-gray-700 transition"
                              >
                                Toggle
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>

          {/* Drag Overlay for smooth animations */}
          <DragOverlay>
            {activeUser && activeNorm ? (
              <div className="bg-white p-3 rounded-lg border-2 border-emerald-500 shadow-xl opacity-90 scale-105 flex justify-between items-center w-full max-w-sm cursor-grabbing">
                <div>
                  <div className="font-bold text-gray-900 text-sm">{activeUser.name}</div>
                  <div className="text-[10px] font-bold text-emerald-700 mt-0.5">
                    [{activeNorm.primaryPosition}{activeNorm.secondaryPosition ? `, ${activeNorm.secondaryPosition}` : ''}]
                  </div>
                  <div className="text-[10px] font-mono text-gray-500 mt-0.5">
                    D:{activeNorm.calculated.def} M:{activeNorm.calculated.mid} F:{activeNorm.calculated.fwd}{activeNorm.attributes.gkRating != null ? ` GK:${activeNorm.attributes.gkRating}` : ''}
                  </div>
                </div>
              </div>
            ) : null}
          </DragOverlay>

        </DndContext>

        {showScoreModal && (
          <MatchScoreModal
            match={match}
            players={players}
            onClose={() => setShowScoreModal(false)}
            onSave={handleSaveScoreAndStats}
            onClearScore={handleClearScore}
          />
        )}

        {editingGuestUid && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
            <form
              onSubmit={handleSaveGuestEdit}
              className="bg-white rounded-2xl shadow-2xl w-full max-w-xs p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <div>
                  <h3 className="text-base font-bold text-gray-900">Edit Guest</h3>
                  <p className="text-xs text-gray-500">{players[editingGuestUid]?.name || editingGuestUid.split(':')[1]}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingGuestUid(null)}
                  className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">Average Rating (1–10)</label>
                  <input
                    type="number"
                    min="1"
                    max="10"
                    step="0.5"
                    value={editGuestRating}
                    onChange={e => setEditGuestRating(e.target.value)}
                    onBlur={() => {
                      const parsed = Number(editGuestRating);
                      if (!Number.isFinite(parsed)) {
                        setEditGuestRating('5');
                      } else {
                        setEditGuestRating(String(Math.round(Math.min(10, Math.max(1, parsed)) * 2) / 2));
                      }
                    }}
                    className="w-full text-sm bg-white border border-gray-300 rounded-lg px-3 py-2 focus:ring-emerald-500 focus:border-emerald-500"
                  />
                  <p className="text-[11px] text-gray-400 mt-1">Applied equally to all attributes (DEF, MID, FWD).</p>
                </div>

                <div>
                  <label className="text-xs font-bold text-gray-700 block mb-1">Preferred Position</label>
                  <select
                    value={editGuestPosition}
                    onChange={e => setEditGuestPosition(e.target.value as Position | 'ANY')}
                    className="w-full text-sm bg-white border border-gray-300 rounded-lg px-3 py-2 focus:ring-emerald-500 focus:border-emerald-500"
                  >
                    <option value="MID">MID</option>
                    <option value="DEF">DEF</option>
                    <option value="FWD">FWD</option>
                    <option value="GK">GK</option>
                    <option value="ANY">Any (Flex)</option>
                  </select>
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingGuestUid(null)}
                  className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-bold py-2 rounded-lg transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingGuest}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold py-2 rounded-lg transition"
                >
                  {savingGuest ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
    </div>
  );
};
