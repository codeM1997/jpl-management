import React, { useState, useEffect } from 'react';
import { collection, addDoc, query, onSnapshot, serverTimestamp, orderBy, updateDoc, doc, runTransaction } from 'firebase/firestore';
import { db } from '../firebase';
import type { Match, UpiPayee } from '../types';
import { Calendar, MapPin, Clock, Edit2, Trash2, X, PlusCircle, Share2, Shield, QrCode, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export const AdminMatches: React.FC = () => {
  const { userData } = useAuth();
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(false);
  
  // Venues State
  const [venues, setVenues] = useState<{id: string, name: string, mapsLink: string}[]>([]);
  const [selectedVenueId, setSelectedVenueId] = useState('');
  const [isAddingVenue, setIsAddingVenue] = useState(false);
  const [newVenueName, setNewVenueName] = useState('');
  const [newVenueLink, setNewVenueLink] = useState('');

  // Payees State
  const [payees, setPayees] = useState<UpiPayee[]>([]);
  const [selectedPayeeId, setSelectedPayeeId] = useState('');
  const [isAddingPayee, setIsAddingPayee] = useState(false);
  const [newPayeeName, setNewPayeeName] = useState('');
  const [newPayeeUpiId, setNewPayeeUpiId] = useState('');
  const [newPayeeQrCode, setNewPayeeQrCode] = useState<string | null>(null);
  const [isCompressingQr, setIsCompressingQr] = useState(false);
  const [legacyUpiId, setLegacyUpiId] = useState('');

  // Form State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('19:00');
  const [tier1Unlock, setTier1Unlock] = useState('');
  const [tier2Unlock, setTier2Unlock] = useState('');
  const [tier3Unlock, setTier3Unlock] = useState('');
  const [maxPlayers, setMaxPlayers] = useState(12);
  const [pricePerPerson, setPricePerPerson] = useState<number | ''>('');
  const [requirePaymentTier1, setRequirePaymentTier1] = useState(false);
  const [requirePaymentTier23, setRequirePaymentTier23] = useState(false);
  const [upiId, setUpiId] = useState('');
  const [youtubeLink, setYoutubeLink] = useState('');
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000); // Check every second for instant UI updates
    return () => clearInterval(timer);
  }, []);

  const toLocalFormat = (d: Date) => {
    const local = new Date(d);
    local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
    return local.toISOString().slice(0, 16);
  };

  const setDefaultTimes = () => {
    const now = new Date();
    setTier1Unlock(toLocalFormat(now));
    const d2 = new Date(now);
    d2.setDate(d2.getDate() + 2);
    setTier2Unlock(toLocalFormat(d2));
    const d3 = new Date(d2);
    d3.setDate(d3.getDate() + 2);
    setTier3Unlock(toLocalFormat(d3));
  };

  useEffect(() => {
    setDefaultTimes();
    
    // Fetch matches
    const qMatches = query(collection(db, 'matches'), orderBy('createdAt', 'desc'));
    const unsubscribeMatches = onSnapshot(qMatches, (snapshot) => {
      const fetchedMatches: Match[] = [];
      snapshot.forEach(d => fetchedMatches.push({ id: d.id, ...d.data() } as Match));
      setMatches(fetchedMatches);
    });

    // Fetch venues
    const qVenues = query(collection(db, 'venues'), orderBy('name', 'asc'));
    const unsubscribeVenues = onSnapshot(qVenues, (snapshot) => {
      const fetchedVenues: any[] = [];
      snapshot.forEach(d => fetchedVenues.push({ id: d.id, ...d.data() }));
      setVenues(fetchedVenues);
    });

    // Fetch payees
    const qPayees = query(collection(db, 'upi_payees'), orderBy('name', 'asc'));
    const unsubscribePayees = onSnapshot(qPayees, (snapshot) => {
      const fetchedPayees: UpiPayee[] = [];
      snapshot.forEach(d => fetchedPayees.push({ id: d.id, ...d.data() } as UpiPayee));
      setPayees(fetchedPayees);
    });

    return () => {
      unsubscribeMatches();
      unsubscribeVenues();
      unsubscribePayees();
    };
  }, []);

  const handleSaveNewVenue = async () => {
    if (!newVenueName.trim() || !newVenueLink.trim()) return;
    try {
      const docRef = await addDoc(collection(db, 'venues'), {
        name: newVenueName.trim(),
        mapsLink: newVenueLink.trim()
      });
      setSelectedVenueId(docRef.id);
      setIsAddingVenue(false);
      setNewVenueName('');
      setNewVenueLink('');
    } catch (err) {
      console.error(err);
      alert('Failed to save venue');
    }
  };

  const handleQrCodeFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsCompressingQr(true);
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 600;
        const scaleSize = Math.min(1, MAX_WIDTH / img.width);
        canvas.width = Math.round(img.width * scaleSize);
        canvas.height = Math.round(img.height * scaleSize);
        
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
        
        const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.7);
        setNewPayeeQrCode(compressedDataUrl);
        setIsCompressingQr(false);
      };
      img.onerror = () => {
        alert("Failed to process QR code image.");
        setIsCompressingQr(false);
      };
    };
    reader.onerror = () => {
      alert("Failed to read image file.");
      setIsCompressingQr(false);
    };
  };

  const handleSaveNewPayee = async () => {
    if (!newPayeeName.trim() || !newPayeeUpiId.trim()) {
      alert('Please provide both Name and UPI ID.');
      return;
    }
    try {
      const docRef = await addDoc(collection(db, 'upi_payees'), {
        name: newPayeeName.trim(),
        upiId: newPayeeUpiId.trim(),
        qrCodeUrl: newPayeeQrCode || '',
        createdAt: serverTimestamp()
      });
      setSelectedPayeeId(docRef.id);
      setIsAddingPayee(false);
      setNewPayeeName('');
      setNewPayeeUpiId('');
      setNewPayeeQrCode(null);
    } catch (err) {
      console.error(err);
      alert('Failed to save payee');
    }
  };

  const handleDeletePayee = async (payeeId: string, payeeName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.confirm(`Are you sure you want to delete payee "${payeeName}"?`)) {
      try {
        const { deleteDoc, doc } = await import('firebase/firestore');
        await deleteDoc(doc(db, 'upi_payees', payeeId));
        if (selectedPayeeId === payeeId) {
          setSelectedPayeeId('');
        }
      } catch (err) {
        console.error(err);
        alert('Failed to delete payee');
      }
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setDate('');
    setSelectedVenueId('');
    setSelectedPayeeId('');
    setIsAddingPayee(false);
    setNewPayeeName('');
    setNewPayeeUpiId('');
    setNewPayeeQrCode(null);
    setLegacyUpiId('');
    setYoutubeLink('');
    setDefaultTimes();
    setMaxPlayers(12);
    setPricePerPerson('');
    setRequirePaymentTier1(false);
    setRequirePaymentTier23(false);
    setUpiId('');
  };

  const handleEditClick = (m: Match) => {
    setEditingId(m.id);
    setDate(m.date);
    setTime(m.time);
    setYoutubeLink(m.youtubeLink || '');
    
    // Find venue by name to set dropdown
    const foundVenue = venues.find(v => v.name === m.venue);
    if (foundVenue) {
      setSelectedVenueId(foundVenue.id);
    } else {
      setSelectedVenueId('');
      alert(`Warning: This match uses a legacy venue "${m.venue}". Please select a venue from the dropdown to continue saving.`);
    }

    // Find payee by UPI ID or name
    if (m.upiId) {
      const foundPayee = payees.find(p => p.upiId.toLowerCase() === m.upiId?.toLowerCase());
      if (foundPayee) {
        setSelectedPayeeId(foundPayee.id);
        setLegacyUpiId('');
      } else {
        setSelectedPayeeId('');
        setLegacyUpiId(m.upiId);
      }
    } else {
      setSelectedPayeeId('');
      setLegacyUpiId('');
    }
    
    setTier1Unlock(toLocalFormat(new Date(m.tier1UnlockTime)));
    setTier2Unlock(toLocalFormat(new Date(m.tier2UnlockTime || (m as any).tier23UnlockTime)));
    setTier3Unlock(toLocalFormat(new Date(m.tier3UnlockTime || (m as any).tier23UnlockTime)));
    setMaxPlayers(m.maxPlayers || 12);
    setPricePerPerson(m.pricePerPerson || '');
    setRequirePaymentTier1(m.requirePaymentTier1 || false);
    setRequirePaymentTier23(m.requirePaymentTier23 || false);
    setUpiId(m.upiId || '');
    
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDelete = async (m: Match) => {
    if (window.confirm('Are you sure you want to delete this match?')) {
      const { deleteDoc, doc } = await import('firebase/firestore');
      
      // Cleanup all associated screenshots before deleting the match
      if (m.payments) {
        for (const uid in m.payments) {
          try {
            if (m.payments[uid].screenshotUrl === "firestore_stored") {
              await deleteDoc(doc(db, 'payment_proofs', `${m.id}_${uid}`));
            }
          } catch (e) {
            console.error("Failed to delete proof", e);
          }
        }
      }
      
      await deleteDoc(doc(db, 'matches', m.id));
    }
  };

  const handleShare = (m: Match) => {
    const d = new Date(m.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const [h, min] = m.time.split(':');
    const hours = parseInt(h, 10);
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const hrs12 = hours % 12 || 12;
    const timeAMPM = `${hrs12}:${min} ${ampm}`;
    const priceStr = m.pricePerPerson ? `\n💵 Price: ₹${m.pricePerPerson}` : '';

    const text = `⚽ *New Football Match!* ⚽\n\n📅 Date: ${d}\n⏰ Time: ${timeAMPM}\n📍 Venue: ${m.venue}${priceStr}\n\n👉 *RSVP Now:* ${window.location.origin}\n_(Tap the link to join the roster)_`;
    
    // Copy to clipboard
    navigator.clipboard.writeText(text).then(() => {
      alert("Match details copied to clipboard! Paste this into your WhatsApp Broadcast List.");
    }).catch(err => {
      console.error("Could not copy text: ", err);
      // Fallback
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
    });
  };

  const handleJoinMatch = async (matchId: string) => {
    if (!userData) return;
    const matchRef = doc(db, 'matches', matchId);
    
    try {
      await runTransaction(db, async (transaction) => {
        const matchDoc = await transaction.get(matchRef);
        if (!matchDoc.exists()) throw new Error("Match not found");
        
        const data = matchDoc.data() as Match;
        let roster = [...data.roster];
        let waitlist = [...data.waitlist];
        const mMaxPlayers = data.maxPlayers || 12;

        if (roster.includes(userData.uid) || waitlist.includes(userData.uid)) {
          alert("You are already in the roster or waitlist!");
          return;
        }

        if (roster.length < mMaxPlayers) {
          if (waitlist.length === 0) {
            roster.push(userData.uid);
          } else {
            // Check tier
            if (userData.tier === 1 || userData.role === 'admin' || userData.role === 'organizer') {
              let hasTier1InWaitlist = false;
              for (const uid of waitlist) {
                const uDoc = await transaction.get(doc(db, 'users', uid));
                if (uDoc.exists()) {
                  const uData = uDoc.data();
                  if (uData.tier === 1 || uData.role === 'admin' || uData.role === 'organizer') {
                    hasTier1InWaitlist = true;
                    break;
                  }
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

        transaction.update(matchRef, { roster, waitlist });
      });
      
      alert("Successfully joined match!");
    } catch (err) {
      console.error("Join Transaction failed:", err);
      alert("Failed to process join. Please try again.");
    }
  };

  const handleOpenTierNow = async (matchId: string, tier: 2 | 3) => {
    try {
      const field = tier === 2 ? 'tier2UnlockTime' : 'tier3UnlockTime';
      // Subtract 1 second to guarantee it is instantly recognized as "open"
      await updateDoc(doc(db, 'matches', matchId), { [field]: new Date(Date.now() - 1000).toISOString() });
    } catch (err) {
      console.error(err);
      alert(`Failed to open for Tier ${tier}.`);
    }
  };

  const handleCloseTierNow = async (matchId: string, tier: 2 | 3) => {
    try {
      const field = tier === 2 ? 'tier2UnlockTime' : 'tier3UnlockTime';
      const futureDate = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
      await updateDoc(doc(db, 'matches', matchId), { [field]: futureDate });
    } catch (err) {
      console.error(err);
      alert(`Failed to close for Tier ${tier}.`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (isAddingVenue) {
      alert("Please click 'Save & Select Venue' to finish adding your new venue before saving the match.");
      return;
    }

    if (isAddingPayee) {
      alert("Please click 'Save & Select Person' to finish adding the payee before saving the match.");
      return;
    }

    setLoading(true);
    
    if (!selectedVenueId) {
      alert("Please select a venue!");
      setLoading(false);
      return;
    }

    const selectedVenue = venues.find(v => v.id === selectedVenueId);
    if (!selectedVenue) {
      alert("Selected venue not found.");
      setLoading(false);
      return;
    }

    // Date Validation
    const matchDateObj = new Date(`${date}T${time}`);
    const t1 = new Date(tier1Unlock);
    const t2 = new Date(tier2Unlock);
    const t3 = new Date(tier3Unlock);
    
    if (t1 >= matchDateObj || t2 >= matchDateObj || t3 >= matchDateObj) {
      alert("Error: Tier unlock times cannot be at or after the match kickoff time!");
      setLoading(false);
      return;
    }
    
    if (t2 <= t1) {
      alert("Error: Tier 2 must unlock after Tier 1.");
      setLoading(false);
      return;
    }
    if (t3 <= t2) {
      alert("Error: Tier 3 must unlock after Tier 2.");
      setLoading(false);
      return;
    }

    const selectedPayee = payees.find(p => p.id === selectedPayeeId);
    const editingMatch = editingId ? matches.find(m => m.id === editingId) : null;
    const finalUpiId = selectedPayee ? selectedPayee.upiId.trim() : (legacyUpiId.trim() || upiId.trim());
    const finalUpiQrCode = selectedPayee ? (selectedPayee.qrCodeUrl || '') : (editingMatch?.upiQrCode || '');
    const finalPayeeName = selectedPayee ? selectedPayee.name.trim() : (editingMatch?.payeeName || '');

    try {
      const matchData = {
        date,
        time,
        venue: selectedVenue.name,
        mapsLink: selectedVenue.mapsLink,
        tier1UnlockTime: new Date(tier1Unlock).toISOString(),
        tier2UnlockTime: new Date(tier2Unlock).toISOString(),
        tier3UnlockTime: new Date(tier3Unlock).toISOString(),
        maxPlayers,
        pricePerPerson: pricePerPerson === '' ? null : Number(pricePerPerson),
        requirePaymentTier1,
        requirePaymentTier23,
        upiId: finalUpiId,
        upiQrCode: finalUpiQrCode,
        payeeName: finalPayeeName,
        youtubeLink: youtubeLink.trim()
      };

      if (editingId) {
        await updateDoc(doc(db, 'matches', editingId), matchData);
      } else {
        await addDoc(collection(db, 'matches'), {
          ...matchData,
          status: 'dormant',
          roster: [],
          waitlist: [],
          teamRed: [],
          teamWhite: [],
          createdAt: serverTimestamp()
        });
      }
      resetForm();
    } catch (error) {
      console.error("Error saving match:", error);
      alert("Failed to save match");
    } finally {
      setLoading(false);
    }
  };

  const selectedPayee = payees.find(p => p.id === selectedPayeeId);

  return (
    <div className="space-y-6">
      {/* Create / Edit Match Form */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 relative">
        {editingId && (
          <button onClick={resetForm} className="absolute top-4 right-4 text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        )}
        <h2 className="text-xl font-bold text-gray-900 mb-4">{editingId ? 'Edit Match' : 'Create New Match'}</h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Date</label>
              <input type="date" required value={date} onChange={e => setDate(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 focus:border-emerald-500" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Kickoff Time</label>
              <input type="time" required value={time} onChange={e => setTime(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 focus:border-emerald-500" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Max Players</label>
              <input type="number" required min="4" max="30" value={maxPlayers} onChange={e => setMaxPlayers(parseInt(e.target.value))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 focus:border-emerald-500" />
            </div>
            <div className="lg:col-span-3">
              <label className="block text-sm font-medium text-gray-700 mb-1">Venue</label>
              {isAddingVenue ? (
                <div className="bg-gray-50 p-4 rounded-lg border border-gray-200 space-y-3">
                  <div className="flex justify-between items-center">
                    <h4 className="font-bold text-gray-900 text-sm">Add New Venue</h4>
                    <button type="button" onClick={() => setIsAddingVenue(false)} className="text-gray-400 hover:text-gray-600"><X className="w-4 h-4" /></button>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Venue Name</label>
                    <input type="text" placeholder="e.g. Central Park Pitch 1" value={newVenueName} onChange={e => setNewVenueName(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Google Maps Link</label>
                    <input type="url" placeholder="https://maps.google.com/..." value={newVenueLink} onChange={e => setNewVenueLink(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 text-sm" />
                  </div>
                  <button type="button" onClick={handleSaveNewVenue} disabled={!newVenueName.trim() || !newVenueLink.trim()}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2 rounded text-sm disabled:opacity-50">
                    Save & Select Venue
                  </button>
                </div>
              ) : (
                <select 
                  required
                  value={selectedVenueId}
                  onChange={e => {
                    if (e.target.value === 'ADD_NEW') setIsAddingVenue(true);
                    else setSelectedVenueId(e.target.value);
                  }}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 focus:border-emerald-500"
                >
                  <option value="" disabled>Select a Venue...</option>
                  {venues.map(v => (
                    <option key={v.id} value={v.id}>{v.name}</option>
                  ))}
                  <option value="ADD_NEW" className="font-bold text-emerald-600">+ Add New Venue...</option>
                </select>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Price per Person (₹)</label>
              <input type="number" placeholder="e.g. 150" min="0" value={pricePerPerson} onChange={e => setPricePerPerson(e.target.value === '' ? '' : parseInt(e.target.value))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 focus:border-emerald-500" />
              
              <label className="flex items-center mt-3 cursor-pointer">
                <input type="checkbox" checked={requirePaymentTier1} onChange={e => setRequirePaymentTier1(e.target.checked)} className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4" />
                <span className="ml-2 text-sm text-gray-700 font-medium">Require screenshot for Tier 1</span>
              </label>
              
              <label className="flex items-center mt-3 cursor-pointer">
                <input type="checkbox" checked={requirePaymentTier23} onChange={e => setRequirePaymentTier23(e.target.checked)} className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4" />
                <span className="ml-2 text-sm text-gray-700 font-medium">Require screenshot for Tier 2/3</span>
              </label>
            </div>
            <div className="lg:col-span-2">
              <div className="flex justify-between items-center mb-1">
                <label className="block text-sm font-medium text-gray-700">Payment Recipient / Person Who Paid</label>
                {selectedPayee && !isAddingPayee && (
                  <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    UPI Active
                  </span>
                )}
              </div>

              {isAddingPayee ? (
                <div className="bg-gray-50 p-4 rounded-lg border border-gray-200 space-y-3">
                  <div className="flex justify-between items-center">
                    <h4 className="font-bold text-gray-900 text-sm">Add Person Who Paid for Match</h4>
                    <button 
                      type="button" 
                      onClick={() => {
                        setIsAddingPayee(false);
                        setNewPayeeName('');
                        setNewPayeeUpiId('');
                        setNewPayeeQrCode(null);
                      }} 
                      className="text-gray-400 hover:text-gray-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Person's Name</label>
                    <input 
                      type="text" 
                      placeholder="e.g. Anshul" 
                      value={newPayeeName} 
                      onChange={e => setNewPayeeName(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 text-sm" 
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">UPI ID</label>
                    <input 
                      type="text" 
                      placeholder="e.g. yourname@okbank" 
                      value={newPayeeUpiId} 
                      onChange={e => setNewPayeeUpiId(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 text-sm" 
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">UPI QR Code (Image)</label>
                    {!newPayeeQrCode ? (
                      <label className="border-2 border-dashed border-gray-300 hover:border-emerald-400 bg-white p-3 rounded-lg flex items-center justify-center gap-2 cursor-pointer transition">
                        <Upload className="w-4 h-4 text-gray-400" />
                        <span className="text-xs text-gray-600 font-medium">
                          {isCompressingQr ? 'Processing Image...' : 'Upload QR Code Image'}
                        </span>
                        <input 
                          type="file" 
                          accept="image/*" 
                          onChange={handleQrCodeFileChange} 
                          className="hidden" 
                          disabled={isCompressingQr}
                        />
                      </label>
                    ) : (
                      <div className="flex items-center gap-3 bg-white p-2 rounded-lg border border-gray-200">
                        <img 
                          src={newPayeeQrCode} 
                          alt="QR Preview" 
                          className="w-14 h-14 object-contain rounded border border-gray-200" 
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-bold text-gray-800">QR Code Ready</p>
                          <p className="text-[11px] text-gray-500">Compressed for fast 100% free storage</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setNewPayeeQrCode(null)}
                          className="p-1 text-gray-400 hover:text-red-500 rounded"
                          title="Remove QR code"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                  <button 
                    type="button" 
                    onClick={handleSaveNewPayee} 
                    disabled={!newPayeeName.trim() || !newPayeeUpiId.trim() || isCompressingQr}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2 rounded text-sm disabled:opacity-50 transition"
                  >
                    Save & Select Person
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <select 
                      value={selectedPayeeId}
                      onChange={e => {
                        if (e.target.value === 'ADD_NEW') {
                          setIsAddingPayee(true);
                        } else {
                          setSelectedPayeeId(e.target.value);
                        }
                      }}
                      className="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 focus:border-emerald-500 text-sm"
                    >
                      <option value="">-- Select Person Who Paid --</option>
                      {payees.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.upiId})
                        </option>
                      ))}
                      {legacyUpiId && !payees.some(p => p.upiId.toLowerCase() === legacyUpiId.toLowerCase()) && (
                        <option value="LEGACY" disabled>
                          Legacy Match UPI: {legacyUpiId}
                        </option>
                      )}
                      <option value="ADD_NEW" className="font-bold text-emerald-600">
                        + Add New Person...
                      </option>
                    </select>
                    {selectedPayee && (
                      <button
                        type="button"
                        onClick={(e) => handleDeletePayee(selectedPayee.id, selectedPayee.name, e)}
                        className="px-2.5 py-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-md border border-gray-200 transition"
                        title={`Delete ${selectedPayee.name} from saved payees`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {selectedPayee && (
                    <div className="flex items-center gap-3 bg-emerald-50/70 border border-emerald-200 rounded-lg p-2.5">
                      {selectedPayee.qrCodeUrl ? (
                        <img 
                          src={selectedPayee.qrCodeUrl} 
                          alt={`${selectedPayee.name}'s QR Code`} 
                          className="w-10 h-10 object-contain rounded border border-emerald-300 bg-white shrink-0"
                          title="QR Code Attached"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded border border-emerald-200 bg-emerald-100 flex items-center justify-center shrink-0 text-emerald-600">
                          <QrCode className="w-5 h-5" />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-gray-900 truncate">{selectedPayee.name}</p>
                        <p className="text-xs font-mono text-emerald-800 truncate">{selectedPayee.upiId}</p>
                      </div>
                      <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded">
                        {selectedPayee.qrCodeUrl ? 'QR Code Added' : 'No QR Code'}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
            
            <div className="lg:col-span-3">
              <label className="block text-sm font-medium text-gray-700 mb-1">YouTube Highlights Link (Optional)</label>
              <input type="url" placeholder="https://youtube.com/watch?v=..." value={youtubeLink} onChange={e => setYoutubeLink(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-emerald-500 focus:border-emerald-500" />
            </div>

            <div className="bg-emerald-50 p-3 rounded-lg border border-emerald-100">
              <label className="block text-sm font-bold text-emerald-800 mb-1">Tier 1 Unlock Time</label>
              <input type="datetime-local" required value={tier1Unlock} onChange={e => setTier1Unlock(e.target.value)}
                max={date && time ? `${date}T${time}` : undefined}
                className="w-full px-3 py-2 border border-emerald-200 rounded-md focus:ring-emerald-500 bg-white" />
            </div>
            <div className="bg-blue-50 p-3 rounded-lg border border-blue-100">
              <label className="block text-sm font-bold text-blue-800 mb-1">Tier 2 Unlock Time</label>
              <input type="datetime-local" required value={tier2Unlock} onChange={e => setTier2Unlock(e.target.value)}
                max={date && time ? `${date}T${time}` : undefined}
                className="w-full px-3 py-2 border border-blue-200 rounded-md focus:ring-blue-500 bg-white" />
            </div>
            <div className="bg-amber-50 p-3 rounded-lg border border-amber-100">
              <label className="block text-sm font-bold text-amber-800 mb-1">Tier 3 Unlock Time</label>
              <input type="datetime-local" required value={tier3Unlock} onChange={e => setTier3Unlock(e.target.value)}
                max={date && time ? `${date}T${time}` : undefined}
                className="w-full px-3 py-2 border border-amber-200 rounded-md focus:ring-amber-500 bg-white" />
            </div>
          </div>
          <button type="submit" disabled={loading || isAddingVenue || isAddingPayee}
            className="w-full bg-gray-900 hover:bg-black text-white font-bold py-3 px-4 rounded-lg mt-4 disabled:opacity-50">
            {loading ? 'Saving...' : (editingId ? 'Save Changes' : 'Create Match Draft (Dormant)')}
          </button>
        </form>
      </div>

      {/* Match List */}
      <div className="space-y-4">
        <h2 className="text-xl font-bold text-gray-900">Matches</h2>
        {matches.length === 0 ? (
          <p className="text-gray-500 text-center py-8">No matches created yet.</p>
        ) : (
          matches.map(match => {
            const isTier2Open = now >= new Date(match.tier2UnlockTime || (match as any).tier23UnlockTime).getTime();
            const isTier3Open = now >= new Date(match.tier3UnlockTime || (match as any).tier23UnlockTime).getTime();
            const isCompleted = match.status === 'completed';

            return (
            <div key={match.id} className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 relative">
              <div className="flex flex-col md:flex-row justify-between items-start mb-4 gap-4">
                <div>
                  <h3 className="text-lg font-bold flex items-center gap-2">
                    <Calendar className="w-5 h-5 text-emerald-600" />
                    {new Date(match.date).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })} at {match.time}
                  </h3>
                  <p className="text-gray-600 flex items-center gap-1 mt-1 text-sm">
                    <MapPin className="w-4 h-4" /> {match.venue}
                  </p>
                  {match.upiId && (
                    <p className="text-gray-600 flex items-center gap-1 mt-1 text-xs">
                      <QrCode className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>UPI: <span className="font-semibold text-gray-800">{match.payeeName ? `${match.payeeName} (${match.upiId})` : match.upiId}</span></span>
                    </p>
                  )}
                  {match.youtubeLink && (
                    <a href={match.youtubeLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 mt-2 text-xs font-bold text-red-600 hover:text-red-700 bg-red-50 px-2 py-1 rounded">
                      ▶ Watch Highlights
                    </a>
                  )}
                </div>
                
                <div className="flex flex-wrap items-center gap-3">
                  {(match.scoreRed !== undefined && match.scoreWhite !== undefined) && (
                    <span className="px-2.5 py-1 rounded-full text-xs font-black bg-amber-50 text-amber-800 border border-amber-200">
                      Red {match.scoreRed} - {match.scoreWhite} White
                    </span>
                  )}
                  <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase ${
                    match.status === 'dormant' ? 'bg-gray-100 text-gray-600' : 
                    match.status === 'completed' ? 'bg-purple-100 text-purple-700' :
                    match.status === 'active' ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'
                  }`}>
                    {match.status}
                  </span>
                  {match.paymentsSettled && (
                    <span className="px-3 py-1 rounded-full text-xs font-black uppercase bg-emerald-600 text-white shadow-xs">
                      ALL PAID
                    </span>
                  )}
                  
                  <div className="flex gap-2">
                    {isCompleted ? (
                      <button 
                        onClick={async () => {
                          if (window.confirm("Re-open this match? It will move back to Published and appear in upcoming matches.")) {
                            await updateDoc(doc(db, 'matches', match.id), { status: 'published' });
                          }
                        }} 
                        className="p-2 bg-purple-50 hover:bg-purple-100 text-purple-700 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1" 
                        title="Re-open Match (returns to Published)"
                      >
                        Re-open
                      </button>
                    ) : (
                      <button 
                        onClick={async () => {
                          if (window.confirm("Archive this match as Completed? Players will only see it in their History.")) {
                            await updateDoc(doc(db, 'matches', match.id), { status: 'completed' });
                          }
                        }} 
                        disabled={now < new Date(`${match.date}T${match.time}`).getTime() + 60 * 60 * 1000}
                        className="p-2 bg-purple-50 hover:bg-purple-100 disabled:opacity-50 disabled:cursor-not-allowed text-purple-700 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1" 
                        title="Mark as Completed (Unlocks 1 hr after kickoff)"
                      >
                        Complete
                      </button>
                    )}
                    
                    {((match.payments && Object.values(match.payments).some((p: any) => p.screenshotUrl)) || (!match.paymentsSettled && (match.pricePerPerson || 0) > 0 && match.roster.length > 0)) && (
                      <button 
                        onClick={async () => {
                          const unpaidOrUnverifiedCount = (match.roster || []).filter(uid => {
                            if (match.paidPlayers?.includes(uid)) return false;
                            return !match.payments?.[uid]?.verified;
                          }).length;

                          const warningPrefix = unpaidOrUnverifiedCount > 0
                            ? `⚠️ Warning: ${unpaidOrUnverifiedCount} roster player(s) are still unpaid or unverified.\n\n`
                            : '';

                          if (window.confirm(`${warningPrefix}Mark payments as settled (ALL PAID) for this match? This will permanently delete all uploaded payment screenshots to save database space. (Player 'Paid' status will remain intact)`)) {
                            const { deleteDoc, doc, updateDoc } = await import('firebase/firestore');
                            let count = 0;
                            const newPayments = match.payments ? { ...match.payments } : undefined;
                            let hasPaymentUpdates = false;
                            
                            if (match.payments && newPayments) {
                              for (const uid in match.payments) {
                                try {
                                  if (match.payments[uid].screenshotUrl) {
                                    if (match.payments[uid].screenshotUrl === "firestore_stored") {
                                      await deleteDoc(doc(db, 'payment_proofs', `${match.id}_${uid}`));
                                    }
                                    delete (newPayments[uid] as any).screenshotUrl;
                                    hasPaymentUpdates = true;
                                    count++;
                                  }
                                } catch (e) {
                                  console.error("Failed to delete proof", e);
                                }
                              }
                            }
                            
                            const updatePayload: Record<string, any> = {
                              paymentsSettled: true,
                              paymentsSettledAt: new Date().toISOString()
                            };
                            if (hasPaymentUpdates && newPayments) {
                              updatePayload.payments = newPayments;
                            }
                            await updateDoc(doc(db, 'matches', match.id), updatePayload);
                            alert(
                              count > 0
                                ? `Payments settled! Match marked as ALL PAID and deleted ${count} screenshot(s) to free up database storage.`
                                : 'Payments settled! Match marked as ALL PAID.'
                            );
                          }
                        }} 
                        className="p-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1" 
                        title="Mark payments as settled and delete all screenshot files to save space"
                      >
                        <Shield className="w-4 h-4" />
                        Settle Payments
                      </button>
                    )}
                    
                    <button onClick={() => handleShare(match)} className="p-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg" title="Share via WhatsApp">
                      <Share2 className="w-4 h-4" />
                    </button>
                    <button onClick={() => handleEditClick(match)} className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg" title="Edit Match">
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button onClick={() => handleDelete(match)} className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg" title="Delete Match">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-gray-50 rounded-lg p-3 text-sm">
                <div>
                  <span className="text-gray-500 flex items-center gap-1"><Clock className="w-3 h-3" /> Tier 1</span>
                  <span className="font-semibold">{new Date(match.tier1UnlockTime).toLocaleString()}</span>
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-gray-500 flex items-center gap-1"><Clock className="w-3 h-3" /> Tier 2</span>
                    {!isCompleted && (
                      isTier2Open ? (
                        <button onClick={() => handleCloseTierNow(match.id, 2)} className="bg-red-100 hover:bg-red-200 text-red-800 px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 transition">
                          <X className="w-3 h-3" /> Close
                        </button>
                      ) : (
                        <button onClick={() => handleOpenTierNow(match.id, 2)} className="bg-blue-100 hover:bg-blue-200 text-blue-800 px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 transition">
                          <Clock className="w-3 h-3" /> Open
                        </button>
                      )
                    )}
                  </div>
                  <span className="font-semibold">{match.tier2UnlockTime ? new Date(match.tier2UnlockTime).toLocaleString() : new Date((match as any).tier23UnlockTime).toLocaleString()}</span>
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-gray-500 flex items-center gap-1"><Clock className="w-3 h-3" /> Tier 3</span>
                    {!isCompleted && (
                      isTier3Open ? (
                        <button onClick={() => handleCloseTierNow(match.id, 3)} className="bg-red-100 hover:bg-red-200 text-red-800 px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 transition">
                          <X className="w-3 h-3" /> Close
                        </button>
                      ) : (
                        <button onClick={() => handleOpenTierNow(match.id, 3)} className="bg-amber-100 hover:bg-amber-200 text-amber-800 px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 transition">
                          <Clock className="w-3 h-3" /> Open
                        </button>
                      )
                    )}
                  </div>
                  <span className="font-semibold">{match.tier3UnlockTime ? new Date(match.tier3UnlockTime).toLocaleString() : new Date((match as any).tier23UnlockTime).toLocaleString()}</span>
                </div>
              </div>
              
              <div className="mt-4 flex gap-2">
                <button 
                  onClick={() => handleJoinMatch(match.id)}
                  disabled={isCompleted || match.roster.includes(userData?.uid || '') || match.waitlist.includes(userData?.uid || '')}
                  className="flex-1 bg-blue-100 hover:bg-blue-200 text-blue-800 disabled:opacity-50 disabled:cursor-not-allowed font-bold py-2 rounded text-sm text-center transition flex items-center justify-center gap-1"
                >
                  <PlusCircle className="w-4 h-4" /> Join Match
                </button>
                <Link to={`/admin/match/${match.id}`} className="flex-1 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-bold py-2 rounded text-sm text-center transition">
                  Manage Roster ({match.roster.length}/{match.maxPlayers || 12})
                </Link>
              </div>
            </div>
            );
          })
        )}
      </div>
    </div>
  );
};
