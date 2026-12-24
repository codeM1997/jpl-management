import React, { useEffect, useState } from 'react';
import { Navbar } from '../components/Navbar';
import { useAuth } from '../context/AuthContext';
import { collection, query, orderBy, onSnapshot, doc, runTransaction, where, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import type { Match, Position } from '../types';
import { Calendar, MapPin, Clock, CheckCircle, AlertCircle, XCircle, Users, Trophy, ChevronDown, ChevronUp, Shield } from 'lucide-react';
import { PaymentModal } from '../components/PaymentModal';

const getPosBadgeColor = (pos?: Position | string) => {
  switch (pos) {
    case 'GK': return 'bg-purple-100 text-purple-800 border-purple-200';
    case 'DEF': return 'bg-blue-100 text-blue-800 border-blue-200';
    case 'MID': return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'FWD':
    case 'ST': return 'bg-amber-100 text-amber-800 border-amber-200';
    default: return 'bg-gray-100 text-gray-700 border-gray-200';
  }
};

export const PlayerDashboard: React.FC = () => {
  const { userData } = useAuth();
  const [upcomingMatch, setUpcomingMatch] = useState<Match | null>(null);
  const [historyMatches, setHistoryMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [teamNames, setTeamNames] = useState<Record<string, string>>({});
  const [expandedMatchIds, setExpandedMatchIds] = useState<Record<string, boolean>>({});
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [pendingIntent, setPendingIntent] = useState<'in' | 'out' | null>(null);
  const [isRSVPing, setIsRSVPing] = useState(false);

  const toggleMatchAccordion = (matchId: string) => {
    setExpandedMatchIds(prev => ({
      ...prev,
      [matchId]: !prev[matchId]
    }));
  };

  useEffect(() => {
    // Update current time every second for precise unlock logic
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!userData) return;
    // Fetch all matches
    const q = query(collection(db, 'matches'), orderBy('createdAt', 'desc'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const matches: Match[] = [];
      snapshot.forEach(doc => matches.push({ id: doc.id, ...doc.data() } as Match));
      
      // Filter upcoming match (first one that is not completed)
      const upcoming = matches.find(m => m.status !== 'completed') || null;
      setUpcomingMatch(upcoming);

      // Filter history matches (completed AND user is in roster)
      const history = matches.filter(m => m.status === 'completed' && m.roster.includes(userData.uid));
      setHistoryMatches(history);
      
      setLoading(false);
    });
    return () => unsubscribe();
  }, [userData]);

  // Fetch user names for roster, waitlist, teams, and history matches
  useEffect(() => {
    const fetchNames = async () => {
      const uidsToFetch = new Set<string>();

      if (upcomingMatch) {
        const isPublished = upcomingMatch.status === 'published' || upcomingMatch.status === 'teams_generated';
        const isRoster = userData?.uid ? upcomingMatch.roster.includes(userData.uid) : false;
        const isWaitlist = userData?.uid ? upcomingMatch.waitlist.includes(userData.uid) : false;
        
        if (isRoster || isWaitlist) {
          upcomingMatch.roster.forEach(uid => uidsToFetch.add(uid));
        }

        if (isPublished) {
          (upcomingMatch.teamRed || []).forEach(uid => uidsToFetch.add(uid));
          (upcomingMatch.teamWhite || []).forEach(uid => uidsToFetch.add(uid));
        }
      }

      // Also collect UIDs from historyMatches
      historyMatches.forEach(m => {
        (m.roster || []).forEach(uid => uidsToFetch.add(uid));
        (m.teamRed || []).forEach(uid => uidsToFetch.add(uid));
        (m.teamWhite || []).forEach(uid => uidsToFetch.add(uid));
        if (m.playerStats) {
          Object.keys(m.playerStats).forEach(uid => uidsToFetch.add(uid));
        }
      });

      const uids = Array.from(uidsToFetch);

      if (uids.length > 0) {
        const names: Record<string, string> = {};
        
        const realUids = uids.filter(uid => !uid.startsWith('guest:'));
        const guestUids = uids.filter(uid => uid.startsWith('guest:'));
        
        // Synthesize guest names instantly
        guestUids.forEach(uid => {
          const guestName = uid.split(':')[1];
          names[uid] = guestName + ' (Guest)';
        });
        
        // Filter out UIDs already resolved
        const missingRealUids = realUids.filter(uid => !teamNames[uid]);

        // Firestore 'in' queries support max 10 items.
        const chunkSize = 10;
        for (let i = 0; i < missingRealUids.length; i += chunkSize) {
          const chunk = missingRealUids.slice(i, i + chunkSize);
          if (chunk.length > 0) {
            const uidsQuery = query(collection(db, 'users'), where('uid', 'in', chunk));
            const snap = await getDocs(uidsQuery);
            snap.forEach((d: any) => {
              names[d.data().uid] = d.data().name;
            });
          }
        }
        if (Object.keys(names).length > 0) {
          setTeamNames(prev => ({ ...prev, ...names }));
        }
      }
    };
    fetchNames();
  }, [upcomingMatch, historyMatches, userData?.uid]);

  const handleRSVP = async (intent: 'in' | 'out', screenshotUrl?: string, paymentMethod?: 'upi' | 'cash') => {
    if (!upcomingMatch || !userData) return;

    const matchRef = doc(db, 'matches', upcomingMatch.id);
    const maxPlayers = upcomingMatch.maxPlayers || 12;

    // Check if payment is required (only if they will join the roster)
    const willJoinRoster = upcomingMatch.roster.length < maxPlayers && upcomingMatch.status !== 'published';
    const isPaymentRequired = upcomingMatch.pricePerPerson && (
      (upcomingMatch.requirePaymentTier1 && userData.tier === 1) ||
      (upcomingMatch.requirePaymentTier23 && userData.tier !== 1)
    );

    if (intent === 'in' && !screenshotUrl && paymentMethod !== 'cash' && isPaymentRequired && willJoinRoster) {
      setPendingIntent('in');
      setShowPaymentModal(true);
      return;
    }

    setIsRSVPing(true);
    try {
      await runTransaction(db, async (transaction) => {
        const matchDoc = await transaction.get(matchRef);
        if (!matchDoc.exists()) throw new Error("Match not found");
        
        const data = matchDoc.data() as Match;
        let roster = [...data.roster];
        let waitlist = [...data.waitlist];

        if (intent === 'in') {
          // If already in either list, do nothing
          if (roster.includes(userData.uid) || waitlist.includes(userData.uid)) return;

          if (roster.length < maxPlayers && data.status !== 'published') {
            if (waitlist.length === 0) {
              roster.push(userData.uid);
            } else {
              // There is a waitlist, but roster has space (someone was removed).
              if (userData.tier === 1) {
                let hasTier1InWaitlist = false;
                for (const uid of waitlist) {
                  const uDoc = await transaction.get(doc(db, 'users', uid));
                  if (uDoc.exists() && uDoc.data().tier === 1) {
                    hasTier1InWaitlist = true;
                    break;
                  }
                }
                
                if (!hasTier1InWaitlist) {
                  roster.push(userData.uid);
                } else {
                  waitlist.push(userData.uid);
                }
              } else {
                waitlist.push(userData.uid);
              }
            }
          } else {
            waitlist.push(userData.uid);
          }
        } else if (intent === 'out') {
          // Remove from both lists if present
          roster = roster.filter(id => id !== userData.uid);
          waitlist = waitlist.filter(id => id !== userData.uid);
        }

        const updateData: any = { roster, waitlist };
        if (screenshotUrl || paymentMethod === 'cash') {
          const currentPayments = data.payments || {};
          updateData.payments = {
            ...currentPayments,
            [userData.uid]: {
              screenshotUrl: paymentMethod === 'cash' ? '' : (screenshotUrl || ''),
              verified: false,
              paymentMethod: paymentMethod === 'cash' ? 'cash' : 'upi',
              uploadedAt: new Date().toISOString()
            }
          };
        }

        transaction.update(matchRef, updateData);
      });

      if (screenshotUrl || paymentMethod === 'cash') {
        setShowPaymentModal(false);
        setPendingIntent(null);
      }
    } catch (err) {
      console.error("RSVP Transaction failed:", err);
      alert("Failed to process RSVP. Please try again.");
    } finally {
      setIsRSVPing(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col">
        <Navbar />
        <main className="flex-grow flex items-center justify-center p-4">
          <div className="w-8 h-8 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
        </main>
      </div>
    );
  }

  // Helper to render the Upcoming Match section
  const renderUpcomingMatch = () => {
    if (!upcomingMatch) {
      return (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-12 text-center text-gray-500 mb-8">
          <Calendar className="w-12 h-12 mx-auto mb-3 text-gray-300" />
          No matches scheduled currently.
        </div>
      );
    }

    const isRoster = upcomingMatch.roster.includes(userData!.uid);
    const isWaitlist = upcomingMatch.waitlist.includes(userData!.uid);
    
    // Visibility & Unlock Logic
    const tier1Time = new Date(upcomingMatch.tier1UnlockTime).getTime();
    const tier2Time = new Date(upcomingMatch.tier2UnlockTime || (upcomingMatch as any).tier23UnlockTime).getTime(); // Fallback for legacy
    const tier3Time = new Date(upcomingMatch.tier3UnlockTime || (upcomingMatch as any).tier23UnlockTime).getTime();
    
    let isUnlocked = false;
    
    if (userData?.tier === 1) {
      isUnlocked = now >= tier1Time;
    } else if (userData?.tier === 2) {
      isUnlocked = now >= tier2Time;
    } else {
      isUnlocked = now >= tier3Time;
    }

    const maxPlayers = upcomingMatch.maxPlayers || 12;

    if (!isUnlocked && !isRoster && !isWaitlist) {
      return (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-12 text-center text-gray-500 mb-8">
          <Calendar className="w-12 h-12 mx-auto mb-3 text-gray-300" />
          No matches scheduled currently.
        </div>
      );
    }

    // --- Published Match Card UI ---
    if (upcomingMatch.status === 'published') {
      return (
        <div className="bg-white rounded-2xl shadow-xl overflow-hidden mb-8 border border-gray-200">
          {/* Header */}
          <div className="bg-gradient-to-r from-emerald-800 to-emerald-600 text-white p-8 text-center relative">
            <h2 className="text-4xl font-black mb-2 tracking-tight uppercase">Match Day</h2>
            <div className="flex items-center justify-center gap-2 text-emerald-100 text-lg font-medium">
              <Calendar className="w-5 h-5" />
              <span>{new Date(upcomingMatch.date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
            </div>
            <div className="flex items-center justify-center gap-2 text-white mt-2 font-black text-2xl">
              <Clock className="w-6 h-6" />
              <span>{upcomingMatch.time} Kickoff</span>
            </div>
          </div>

          {/* Venue */}
          <div className="bg-gray-50 border-b border-gray-200 p-4 flex justify-center">
            <a 
              href={upcomingMatch.mapsLink} target="_blank" rel="noreferrer"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-white hover:bg-gray-50 transition border border-gray-200 shadow-sm"
            >
              <MapPin className="w-5 h-5 text-emerald-600" />
              <span className="font-bold text-gray-800">{upcomingMatch.venue}</span>
            </a>
          </div>

          {/* Teams */}
          <div className="grid grid-cols-1 md:grid-cols-2">
            {/* Team Red */}
            <div className="p-6 md:border-r border-gray-200 bg-red-50">
              <h3 className="text-2xl font-black text-red-800 text-center mb-4 uppercase tracking-wider flex items-center justify-center gap-2">
                <span className="w-4 h-4 rounded-full bg-red-600 block"></span> Team Red
              </h3>
              <div className="space-y-3">
                {upcomingMatch.teamRed.map((uid, i) => {
                  const pos = upcomingMatch.teamRedPositions?.[uid];
                  return (
                    <div key={i} className="flex justify-between items-center bg-white p-3 rounded-lg border border-red-100 shadow-xs">
                      <div className="flex items-center gap-2">
                        {pos && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-red-100 text-red-800 border border-red-200">
                            {pos}
                          </span>
                        )}
                        <span className="font-bold text-gray-900">
                          {uid === userData?.uid ? <span className="text-emerald-600 font-black">{userData.name} (You)</span> : (teamNames[uid] || 'Loading...')}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Team White */}
            <div className="p-6 bg-slate-50">
              <h3 className="text-2xl font-black text-slate-700 text-center mb-4 uppercase tracking-wider flex items-center justify-center gap-2">
                <span className="w-4 h-4 rounded-full bg-white border-2 border-slate-300 block"></span> Team White
              </h3>
              <div className="space-y-3">
                {upcomingMatch.teamWhite.map((uid, i) => {
                  const pos = upcomingMatch.teamWhitePositions?.[uid];
                  return (
                    <div key={i} className="flex justify-between items-center bg-white p-3 rounded-lg border border-slate-200 shadow-xs">
                      <div className="flex items-center gap-2">
                        {pos && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-slate-200 text-slate-800 border border-slate-300">
                            {pos}
                          </span>
                        )}
                        <span className="font-bold text-gray-900">
                          {uid === userData?.uid ? <span className="text-emerald-600 font-black">{userData.name} (You)</span> : (teamNames[uid] || 'Loading...')}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          
          {/* Payment Info for Roster Players */}
          {isRoster && upcomingMatch.pricePerPerson && !upcomingMatch.paidPlayers?.includes(userData?.uid || '') && upcomingMatch.payments?.[userData?.uid || '']?.paymentMethod === 'cash' && !upcomingMatch.payments?.[userData?.uid || '']?.verified && (
            <div className="bg-amber-50 border-t border-amber-200 text-amber-800 p-6 text-sm text-center">
              <p className="font-bold mb-1 flex items-center justify-center gap-1">
                <AlertCircle className="w-5 h-5" /> Payment Pending (Cash)
              </p>
              <p>Please pay <b>₹{upcomingMatch.pricePerPerson}</b> in cash to the organizer.</p>
            </div>
          )}
          {isRoster && upcomingMatch.pricePerPerson && upcomingMatch.upiId && !upcomingMatch.paidPlayers?.includes(userData?.uid || '') && !upcomingMatch.payments?.[userData?.uid || ''] && (
            <div className="bg-blue-50 border-t border-blue-200 text-blue-800 p-6 text-sm text-center">
              <p className="font-bold mb-1 flex items-center justify-center gap-1">
                <AlertCircle className="w-5 h-5" /> Payment Info
              </p>
              <p>Please pay <b>₹{upcomingMatch.pricePerPerson}</b> to <b>{upcomingMatch.upiId}</b>{upcomingMatch.payeeName ? ` (${upcomingMatch.payeeName})` : ''}.</p>
            </div>
          )}

          {/* Action Area for Waitlist (Published) */}
          {!isRoster && (
            <div className="p-6 bg-white border-t border-gray-200">
              {isWaitlist ? (
                <div className="text-center max-w-sm mx-auto">
                  <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-amber-100 mb-3">
                    <AlertCircle className="w-6 h-6 text-amber-600" />
                  </div>
                  <h3 className="text-lg font-bold text-gray-900 mb-1">You're on the Waitlist</h3>
                  <p className="text-gray-500 mb-4 text-sm">Position: #{upcomingMatch.waitlist.indexOf(userData!.uid) + 1}</p>
                  <button 
                    onClick={() => handleRSVP('out')}
                    disabled={isRSVPing}
                    className="w-full bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-600 font-bold py-2.5 px-4 rounded-xl transition border border-red-200 flex justify-center items-center gap-2 text-sm"
                  >
                    {isRSVPing ? <div className="w-4 h-4 border-2 border-red-600 border-t-transparent rounded-full animate-spin"></div> : null}
                    Leave Waitlist
                  </button>
                </div>
              ) : (
                <div className="text-center max-w-sm mx-auto">
                  <h3 className="text-base font-bold text-gray-900 mb-3">Teams are already published.</h3>
                  <button 
                    onClick={() => handleRSVP('in')}
                    disabled={isRSVPing}
                    className="w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold py-3 px-4 rounded-xl shadow-md transition flex justify-center items-center gap-2"
                  >
                    {isRSVPing ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : <AlertCircle className="w-5 h-5" />}
                    Join Waitlist
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden mb-8 max-w-md mx-auto">
        {/* Header */}
        <div className="bg-emerald-700 text-white p-6 text-center">
          <h2 className="text-2xl font-black mb-1">Next Match</h2>
          <div className="flex items-center justify-center gap-2 text-emerald-100">
            <Calendar className="w-4 h-4" />
            <span>{new Date(upcomingMatch.date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
          </div>
          <div className="flex items-center justify-center gap-2 text-emerald-100 mt-1 font-bold text-lg">
            <Clock className="w-4 h-4" />
            <span>{upcomingMatch.time} Kickoff</span>
          </div>
        </div>

        <div className="p-6">
          <a 
            href={upcomingMatch.mapsLink} target="_blank" rel="noreferrer"
            className="flex items-start gap-3 p-3 rounded-xl bg-gray-50 hover:bg-gray-100 transition border border-gray-200 mb-6"
          >
            <MapPin className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-gray-900 leading-tight">{upcomingMatch.venue}</p>
              <p className="text-sm text-gray-500 mt-1">Tap to open in Google Maps</p>
            </div>
          </a>

          {/* Status Section */}
          <div className="mb-6">
            <div className="flex justify-between items-center mb-2">
              <h3 className="font-bold text-gray-700 uppercase tracking-wider text-xs">Roster Status</h3>
              <span className="font-black text-lg text-emerald-600">{upcomingMatch.roster.length} <span className="text-gray-400 text-sm font-medium">/ {maxPlayers}</span></span>
            </div>
            
            <div className="w-full bg-gray-100 rounded-full h-3 mb-2 overflow-hidden flex">
              <div className="bg-emerald-500 h-3" style={{ width: `${Math.min((upcomingMatch.roster.length / maxPlayers) * 100, 100)}%` }}></div>
            </div>
            {upcomingMatch.waitlist.length > 0 && (
              <p className="text-xs text-amber-600 font-bold text-right">{upcomingMatch.waitlist.length} on waitlist</p>
            )}
            
            {isRoster && upcomingMatch.roster.length > 0 && (
              <div className="mt-4 border border-gray-200 rounded-xl bg-gray-50 p-4">
                <h4 className="text-sm font-bold text-gray-700 mb-3 flex items-center gap-2">
                  <Users className="w-4 h-4" /> Players Joined
                </h4>
                <div className="flex flex-col gap-2">
                  {upcomingMatch.roster.map((uid, index) => (
                    <div key={uid} className="flex items-center gap-2 bg-white px-3 py-2 rounded-lg border border-gray-100 shadow-sm">
                      <span className="text-gray-400 font-medium text-sm w-4">{index + 1}.</span>
                      <span className="font-bold text-gray-900 text-sm">
                        {uid === userData?.uid ? <span className="text-emerald-600">You</span> : (teamNames[uid] || 'Loading...')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <hr className="my-6 border-gray-100" />

          {/* Action Area */}
          {isRoster ? (
            <div className="text-center">
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-emerald-100 mb-4">
                <CheckCircle className="w-8 h-8 text-emerald-600" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-1">You're In!</h3>
              <p className="text-gray-500 mb-6">See you on the pitch.</p>
              
              {upcomingMatch.pricePerPerson && !upcomingMatch.paidPlayers?.includes(userData?.uid || '') && upcomingMatch.payments?.[userData?.uid || '']?.paymentMethod === 'cash' && !upcomingMatch.payments?.[userData?.uid || '']?.verified && (
                <div className="bg-amber-50 border border-amber-200 text-amber-800 p-4 rounded-xl mb-6 text-sm text-left shadow-sm">
                  <p className="font-bold mb-1 flex items-center gap-1">
                    <AlertCircle className="w-4 h-4" /> Payment Pending (Cash)
                  </p>
                  <p>Please pay <b>₹{upcomingMatch.pricePerPerson}</b> in cash to the organizer.</p>
                </div>
              )}
              {upcomingMatch.pricePerPerson && upcomingMatch.upiId && !upcomingMatch.paidPlayers?.includes(userData?.uid || '') && !upcomingMatch.payments?.[userData?.uid || ''] && (
                <div className="bg-blue-50 border border-blue-200 text-blue-800 p-4 rounded-xl mb-6 text-sm text-left shadow-sm">
                  <p className="font-bold mb-1 flex items-center gap-1">
                    <AlertCircle className="w-4 h-4" /> Payment Info
                  </p>
                  <p>Please pay <b>₹{upcomingMatch.pricePerPerson}</b> to <b>{upcomingMatch.upiId}</b>{upcomingMatch.payeeName ? ` (${upcomingMatch.payeeName})` : ''}.</p>
                </div>
              )}

              <button 
                onClick={() => handleRSVP('out')}
                disabled={isRSVPing}
                className="w-full bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-600 font-bold py-3 px-4 rounded-xl transition border border-red-200 flex justify-center items-center gap-2"
              >
                {isRSVPing ? <div className="w-5 h-5 border-2 border-red-600 border-t-transparent rounded-full animate-spin"></div> : null}
                Drop Out
              </button>
            </div>
          ) : isWaitlist ? (
            <div className="text-center">
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-amber-100 mb-4">
                <AlertCircle className="w-8 h-8 text-amber-600" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-1">You're on the Waitlist</h3>
              <p className="text-gray-500 mb-6">Position: #{upcomingMatch.waitlist.indexOf(userData!.uid) + 1}</p>
              <button 
                onClick={() => handleRSVP('out')}
                disabled={isRSVPing}
                className="w-full bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-600 font-bold py-3 px-4 rounded-xl transition border border-red-200 flex justify-center items-center gap-2"
              >
                {isRSVPing ? <div className="w-5 h-5 border-2 border-red-600 border-t-transparent rounded-full animate-spin"></div> : null}
                Leave Waitlist
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {upcomingMatch.roster.length < maxPlayers ? (
                <button 
                  onClick={() => handleRSVP('in')}
                  disabled={isRSVPing}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-4 px-4 rounded-xl shadow-lg transition flex justify-center items-center gap-2 text-lg"
                >
                  {isRSVPing ? <div className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : <CheckCircle className="w-6 h-6" />}
                  I'm In {upcomingMatch.pricePerPerson ? `- ₹${upcomingMatch.pricePerPerson}` : ''}
                </button>
              ) : (
                <button 
                  onClick={() => handleRSVP('in')}
                  disabled={isRSVPing}
                  className="w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold py-4 px-4 rounded-xl shadow-lg transition flex justify-center items-center gap-2 text-lg"
                >
                  {isRSVPing ? <div className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : <AlertCircle className="w-6 h-6" />}
                  Join Waitlist
                </button>
              )}
              <button className="w-full bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold py-3 px-4 rounded-xl transition flex justify-center items-center gap-2">
                <XCircle className="w-5 h-5" /> Can't Make It
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <Navbar />
      
      <main className="flex-grow max-w-4xl w-full mx-auto p-4 sm:p-6 lg:p-8">
        {renderUpcomingMatch()}

        {showPaymentModal && upcomingMatch && (
          <PaymentModal
            match={upcomingMatch}
            userId={userData!.uid}
            allowCashPayment={Boolean(userData?.allowCashPayment)}
            onClose={() => {
              setShowPaymentModal(false);
              setPendingIntent(null);
            }}
            onSuccess={(url) => handleRSVP(pendingIntent!, url, 'upi')}
            onPayCash={() => handleRSVP(pendingIntent!, undefined, 'cash')}
          />
        )}

        {/* History Section */}
        {historyMatches.length > 0 && (
          <div className="mt-12">
            <h2 className="text-2xl font-black text-gray-900 mb-6 tracking-tight">Your Match History</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {historyMatches.map(m => {
                const hasScore = m.scoreRed !== undefined && m.scoreWhite !== undefined;
                const isExpanded = !!expandedMatchIds[m.id];
                const redPlayers = m.teamRed || [];
                const whitePlayers = m.teamWhite || [];

                return (
                  <div key={m.id} className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm flex flex-col justify-between transition-all">
                    <div>
                      <h3 className="font-bold text-gray-900 text-lg flex items-center gap-2">
                        <Calendar className="w-5 h-5 text-gray-400" />
                        {new Date(m.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                      </h3>
                      <p className="text-gray-500 text-sm mt-1 flex items-center gap-1">
                        <MapPin className="w-4 h-4" /> {m.venue}
                      </p>

                      {hasScore && (
                        <div className="mt-3">
                          {/* Accordion Toggle Bar */}
                          <button
                            type="button"
                            onClick={() => toggleMatchAccordion(m.id)}
                            className="w-full p-2.5 bg-gray-50 hover:bg-gray-100/90 active:bg-gray-200/60 rounded-lg border border-gray-200 flex items-center justify-between transition cursor-pointer group text-left"
                            title={isExpanded ? 'Collapse player stats' : 'Expand player stats table'}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="font-bold text-xs text-gray-800 flex items-center gap-1.5 shrink-0">
                                <Trophy className="w-3.5 h-3.5 text-amber-500" />
                                <span>Red {m.scoreRed} - {m.scoreWhite} White</span>
                              </div>
                              <span className="text-gray-400 group-hover:text-gray-600 transition shrink-0">
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5 text-gray-500" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 text-gray-500" />
                                )}
                              </span>
                            </div>

                            {userData && m.playerStats?.[userData.uid] && (
                              <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1.5 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 shrink-0">
                                {m.playerStats[userData.uid].goals > 0 && (
                                  <span>⚽ {m.playerStats[userData.uid].goals}</span>
                                )}
                                {m.playerStats[userData.uid].assists > 0 && (
                                  <span>👟 {m.playerStats[userData.uid].assists}</span>
                                )}
                                {m.playerStats[userData.uid].goals === 0 && m.playerStats[userData.uid].assists === 0 && (
                                  <span className="text-gray-500 font-normal">Played</span>
                                )}
                              </div>
                            )}
                          </button>

                          {/* Expanded Tabular Stats View */}
                          {isExpanded && (
                            <div className="mt-3 space-y-3 bg-gray-50/70 p-2.5 sm:p-3 rounded-xl border border-gray-200 text-xs animate-fade-in">
                              {/* Team Red Table */}
                              <div className="bg-white rounded-lg border border-red-100 overflow-hidden shadow-2xs">
                                <div className="bg-red-50/90 px-2.5 py-1.5 border-b border-red-100 flex items-center justify-between text-xs font-bold text-red-800">
                                  <span className="flex items-center gap-1">
                                    <Shield className="w-3 h-3 text-red-600" /> Team Red
                                  </span>
                                  <span className="text-[10px] bg-red-100 text-red-700 font-bold px-1.5 py-0.5 rounded-full">
                                    {m.scoreRed ?? 0} Goals
                                  </span>
                                </div>
                                {redPlayers.length > 0 ? (
                                  <table className="w-full text-left text-xs">
                                    <thead>
                                      <tr className="text-[10px] text-gray-400 uppercase border-b border-gray-100 bg-gray-50/50">
                                        <th className="py-1 px-2.5 font-bold">Player</th>
                                        <th className="py-1 px-1.5 text-center font-bold" title="Goals">⚽ G</th>
                                        <th className="py-1 px-1.5 text-center font-bold" title="Assists">👟 A</th>
                                        <th className="py-1 px-1.5 text-center font-bold" title="Own Goals">OG</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100">
                                      {redPlayers.map(uid => {
                                        const name = teamNames[uid] || (uid.startsWith('guest:') ? `${uid.split(':')[1]} (Guest)` : uid);
                                        const pos = m.teamRedPositions?.[uid];
                                        const stats = m.playerStats?.[uid] || { goals: 0, assists: 0, ownGoals: 0 };
                                        const isCurrentUser = uid === userData?.uid;

                                        return (
                                          <tr key={uid} className={isCurrentUser ? 'bg-emerald-50/60 font-medium' : 'hover:bg-gray-50/40'}>
                                            <td className="py-1.5 px-2.5">
                                              <div className="flex items-center gap-1.5 min-w-0">
                                                {pos && (
                                                  <span className={`px-1 py-0.2 rounded text-[8px] font-black uppercase border shrink-0 ${getPosBadgeColor(pos)}`}>
                                                    {pos}
                                                  </span>
                                                )}
                                                <span className={`truncate text-xs ${isCurrentUser ? 'font-bold text-emerald-950' : 'text-gray-800'}`} title={name}>
                                                  {name} {isCurrentUser && <span className="text-[9px] text-emerald-600 font-bold">(You)</span>}
                                                </span>
                                              </div>
                                            </td>
                                            <td className={`py-1.5 px-1.5 text-center font-mono ${stats.goals > 0 ? 'font-bold text-gray-900 bg-emerald-50/40' : 'text-gray-400'}`}>
                                              {stats.goals || 0}
                                            </td>
                                            <td className={`py-1.5 px-1.5 text-center font-mono ${stats.assists > 0 ? 'font-bold text-indigo-700 bg-indigo-50/40' : 'text-gray-400'}`}>
                                              {stats.assists || 0}
                                            </td>
                                            <td className={`py-1.5 px-1.5 text-center font-mono ${stats.ownGoals && stats.ownGoals > 0 ? 'font-bold text-red-600 bg-red-50/40' : 'text-gray-400'}`}>
                                              {stats.ownGoals || 0}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                ) : (
                                  <p className="text-gray-400 italic text-[11px] text-center py-2">No players listed</p>
                                )}
                              </div>

                              {/* Team White Table */}
                              <div className="bg-white rounded-lg border border-slate-200 overflow-hidden shadow-2xs">
                                <div className="bg-slate-100/90 px-2.5 py-1.5 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-800">
                                  <span className="flex items-center gap-1">
                                    <Shield className="w-3 h-3 text-slate-500" /> Team White
                                  </span>
                                  <span className="text-[10px] bg-slate-200 text-slate-700 font-bold px-1.5 py-0.5 rounded-full">
                                    {m.scoreWhite ?? 0} Goals
                                  </span>
                                </div>
                                {whitePlayers.length > 0 ? (
                                  <table className="w-full text-left text-xs">
                                    <thead>
                                      <tr className="text-[10px] text-gray-400 uppercase border-b border-gray-100 bg-gray-50/50">
                                        <th className="py-1 px-2.5 font-bold">Player</th>
                                        <th className="py-1 px-1.5 text-center font-bold" title="Goals">⚽ G</th>
                                        <th className="py-1 px-1.5 text-center font-bold" title="Assists">👟 A</th>
                                        <th className="py-1 px-1.5 text-center font-bold" title="Own Goals">OG</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100">
                                      {whitePlayers.map(uid => {
                                        const name = teamNames[uid] || (uid.startsWith('guest:') ? `${uid.split(':')[1]} (Guest)` : uid);
                                        const pos = m.teamWhitePositions?.[uid];
                                        const stats = m.playerStats?.[uid] || { goals: 0, assists: 0, ownGoals: 0 };
                                        const isCurrentUser = uid === userData?.uid;

                                        return (
                                          <tr key={uid} className={isCurrentUser ? 'bg-emerald-50/60 font-medium' : 'hover:bg-gray-50/40'}>
                                            <td className="py-1.5 px-2.5">
                                              <div className="flex items-center gap-1.5 min-w-0">
                                                {pos && (
                                                  <span className={`px-1 py-0.2 rounded text-[8px] font-black uppercase border shrink-0 ${getPosBadgeColor(pos)}`}>
                                                    {pos}
                                                  </span>
                                                )}
                                                <span className={`truncate text-xs ${isCurrentUser ? 'font-bold text-emerald-950' : 'text-gray-800'}`} title={name}>
                                                  {name} {isCurrentUser && <span className="text-[9px] text-emerald-600 font-bold">(You)</span>}
                                                </span>
                                              </div>
                                            </td>
                                            <td className={`py-1.5 px-1.5 text-center font-mono ${stats.goals > 0 ? 'font-bold text-gray-900 bg-emerald-50/40' : 'text-gray-400'}`}>
                                              {stats.goals || 0}
                                            </td>
                                            <td className={`py-1.5 px-1.5 text-center font-mono ${stats.assists > 0 ? 'font-bold text-indigo-700 bg-indigo-50/40' : 'text-gray-400'}`}>
                                              {stats.assists || 0}
                                            </td>
                                            <td className={`py-1.5 px-1.5 text-center font-mono ${stats.ownGoals && stats.ownGoals > 0 ? 'font-bold text-red-600 bg-red-50/40' : 'text-gray-400'}`}>
                                              {stats.ownGoals || 0}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                ) : (
                                  <p className="text-gray-400 italic text-[11px] text-center py-2">No players listed</p>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    {m.youtubeLink && (
                      <a 
                        href={m.youtubeLink} 
                        target="_blank" 
                        rel="noreferrer"
                        className="mt-4 bg-red-50 hover:bg-red-100 text-red-600 font-bold py-2 px-4 rounded-lg flex items-center justify-center gap-2 transition"
                      >
                        ▶ Watch Highlights
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
