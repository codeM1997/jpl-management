import React, { useState, useRef } from 'react';
import { X, Upload, CheckCircle, AlertTriangle, ShieldCheck, Loader2, Banknote } from 'lucide-react';
import type { Match } from '../types';

interface PaymentModalProps {
  match: Match;
  userId: string;
  allowCashPayment?: boolean;
  onClose: () => void;
  onSuccess: (screenshotUrl: string) => Promise<void> | void;
  onPayCash?: () => Promise<void> | void;
}

interface VerificationResponse {
  status: 'verified' | 'rejected' | 'unavailable';
  utr?: string | null;
  reason?: string;
  details?: Record<string, unknown>;
}

type VerificationState = 'idle' | 'verified' | 'fallback';

const MAX_IMAGE_WIDTH = 800;

async function computeFileHash(file: File): Promise<string | null> {
  if (!window.crypto?.subtle) return null;
  try {
    const buffer = await file.arrayBuffer();
    const digest = await window.crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const scaleSize = Math.min(1, MAX_IMAGE_WIDTH / img.width);
        canvas.width = Math.round(img.width * scaleSize);
        canvas.height = Math.round(img.height * scaleSize);

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not initialize image canvas.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
}

async function isDuplicateFingerprint(fingerprintId: string, matchId: string, userId: string): Promise<boolean> {
  try {
    const { doc, getDoc } = await import('firebase/firestore');
    const { db } = await import('../firebase');
    const snap = await getDoc(doc(db, 'payment_fingerprints', fingerprintId));
    if (!snap.exists()) return false;
    const data = snap.data();
    return data.matchId !== matchId || data.userId !== userId;
  } catch {
    return false;
  }
}

function toIsoTimestamp(value: unknown): string | undefined {
  if (!value) return undefined;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
  }
  if (typeof value === 'object' && value !== null) {
    if ('toDate' in value && typeof (value as { toDate: unknown }).toDate === 'function') {
      const date = (value as { toDate: () => Date }).toDate();
      return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
    }
    if ('seconds' in value && typeof (value as { seconds: unknown }).seconds === 'number') {
      const seconds = (value as { seconds: number }).seconds;
      const nanoseconds =
        'nanoseconds' in value && typeof (value as { nanoseconds: unknown }).nanoseconds === 'number'
          ? (value as { nanoseconds: number }).nanoseconds
          : 0;
      return new Date(seconds * 1000 + Math.floor(nanoseconds / 1e6)).toISOString();
    }
  }
  return undefined;
}

async function verifyScreenshotWithAI(
  imageDataUrl: string,
  expectedAmount: number,
  payeeName?: string,
  upiId?: string,
  matchCreatedAt?: string
): Promise<VerificationResponse> {
  try {
    const response = await fetch('/api/verify-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageDataUrl,
        expectedAmount,
        payeeName,
        upiId,
        matchCreatedAt
      })
    });

    if (!response.ok) {
      return { status: 'unavailable', reason: `HTTP ${response.status}` };
    }

    const data = (await response.json()) as VerificationResponse;
    if (data.status === 'verified' || data.status === 'rejected' || data.status === 'unavailable') {
      return data;
    }
    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable', reason: 'Network error reaching /api/verify-payment' };
  }
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  match,
  userId,
  allowCashPayment = false,
  onClose,
  onSuccess,
  onPayCash
}) => {
  const [uploading, setUploading] = useState(false);
  const [payingCash, setPayingCash] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [verificationState, setVerificationState] = useState<VerificationState>('idle');
  const [verifiedUtr, setVerifiedUtr] = useState<string | null>(null);
  const [currentImageHash, setCurrentImageHash] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const verificationRequestIdRef = useRef(0);

  const price = match.pricePerPerson || 0;
  const upiId = match.upiId || '';

  const resetSelection = (error: string | null = null) => {
    verificationRequestIdRef.current += 1;
    setPreview(null);
    setVerifying(false);
    setVerificationState('idle');
    setVerifiedUtr(null);
    setCurrentImageHash(null);
    setErrorMessage(error);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const requestId = ++verificationRequestIdRef.current;
    setErrorMessage(null);
    setVerificationState('idle');
    setVerifiedUtr(null);
    setVerifying(true);

    try {
      const [compressedDataUrl, imageHash] = await Promise.all([
        compressImageFile(file),
        computeFileHash(file)
      ]);
      if (requestId !== verificationRequestIdRef.current) return;

      setPreview(compressedDataUrl);
      setCurrentImageHash(imageHash);

      if (imageHash) {
        const duplicateImage = await isDuplicateFingerprint(`hash_${imageHash}`, match.id, userId);
        if (requestId !== verificationRequestIdRef.current) return;
        if (duplicateImage) {
          resetSelection('This screenshot has already been used. Please upload a fresh payment screenshot.');
          return;
        }
      }

      const matchCreatedAt = toIsoTimestamp(match.createdAt);
      const aiResult = await verifyScreenshotWithAI(compressedDataUrl, price, match.payeeName, upiId, matchCreatedAt);
      if (requestId !== verificationRequestIdRef.current) return;

      console.group('[PaymentAI] Verification Output');
      console.log('File:', file.name, '| Expected Amount:', price);
      console.log('Result:', aiResult);
      console.groupEnd();

      if (aiResult.status === 'rejected') {
        resetSelection(aiResult.reason || 'This does not appear to be a valid payment screenshot.');
        return;
      }

      if (aiResult.status === 'verified') {
        const cleanUtr = aiResult.utr ? aiResult.utr.trim().replace(/[^a-zA-Z0-9_-]/g, '') : null;
        if (cleanUtr) {
          const duplicateUtr = await isDuplicateFingerprint(`utr_${cleanUtr}`, match.id, userId);
          if (requestId !== verificationRequestIdRef.current) return;
          if (duplicateUtr) {
            resetSelection('This UPI transaction (UTR) has already been used for another registration.');
            return;
          }
        }
        setVerifiedUtr(cleanUtr);
        setVerificationState('verified');
      } else {
        // Fallback to standard manual organizer verification when AI service is unavailable
        setVerificationState('fallback');
      }
    } catch {
      if (requestId !== verificationRequestIdRef.current) return;
      resetSelection('Could not read the selected image. Please try another screenshot.');
    } finally {
      if (requestId === verificationRequestIdRef.current) {
        setVerifying(false);
      }
    }
  };

  const handleUpload = async () => {
    if (!preview || verifying) return;
    setUploading(true);
    try {
      const { doc, setDoc } = await import('firebase/firestore');
      const { db } = await import('../firebase');

      const proofId = `${match.id}_${userId}`;
      const nowIso = new Date().toISOString();

      await setDoc(doc(db, 'payment_proofs', proofId), {
        matchId: match.id,
        userId: userId,
        dataUrl: preview,
        imageHash: currentImageHash,
        utr: verifiedUtr,
        verificationStatus: verificationState,
        createdAt: nowIso
      });

      const fingerprintWrites: Promise<void>[] = [];
      if (currentImageHash) {
        fingerprintWrites.push(
          setDoc(doc(db, 'payment_fingerprints', `hash_${currentImageHash}`), {
            type: 'hash',
            matchId: match.id,
            userId,
            createdAt: nowIso
          })
        );
      }
      if (verifiedUtr) {
        fingerprintWrites.push(
          setDoc(doc(db, 'payment_fingerprints', `utr_${verifiedUtr}`), {
            type: 'utr',
            matchId: match.id,
            userId,
            createdAt: nowIso
          })
        );
      }
      if (fingerprintWrites.length > 0) {
        await Promise.allSettled(fingerprintWrites);
      }

      // Wait for the RSVP transaction to complete before stopping the spinner
      await onSuccess("firestore_stored");
    } catch (err) {
      console.error("Upload failed", err);
      alert("Failed to upload screenshot. Please try again.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-md max-h-[92vh] flex flex-col overflow-hidden shadow-2xl animate-fade-in-up">
        <div className="bg-emerald-600 p-4 text-white flex justify-between items-center relative overflow-hidden shrink-0">
          <div className="absolute -right-4 -top-4 w-24 h-24 bg-white/10 rounded-full blur-2xl"></div>
          <h2 className="text-xl font-black relative z-10">Secure Your Spot</h2>
          <button onClick={onClose} className="text-emerald-100 hover:text-white transition relative z-10">
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto">
          <div className="text-center mb-6">
            <p className="text-gray-500 text-sm font-medium mb-1">Match Fee</p>
            <div className="text-5xl font-black text-gray-900">₹{price}</div>
          </div>

          <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 mb-6 text-center">
            <p className="text-sm font-bold text-gray-700 uppercase tracking-wider mb-2">
              1. Send Payment To {match.payeeName ? `(${match.payeeName})` : ''}
            </p>

            {match.upiQrCode && (
              <div className="mb-3 flex flex-col items-center">
                <div className="p-2 bg-white rounded-xl shadow-sm border border-gray-200 inline-block">
                  <img
                    src={match.upiQrCode}
                    alt="UPI QR Code"
                    className="w-44 h-44 object-contain rounded-lg"
                  />
                </div>
                <p className="text-[11px] text-gray-500 mt-1 font-medium">Scan QR code using GPay, PhonePe, or Paytm</p>
              </div>
            )}

            <div className="flex items-center justify-center gap-2 mb-2">
              <span className="text-lg md:text-xl font-black text-emerald-700 select-all tracking-wide font-mono">{upiId}</span>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(upiId);
                  alert("UPI ID copied to clipboard!");
                }}
                className="p-1.5 px-3 text-xs font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded-lg transition"
                title="Copy UPI ID"
              >
                Copy
              </button>
            </div>
            <p className="text-xs text-gray-500 font-medium">Open any UPI app and send exactly <span className="font-bold text-gray-800">₹{price}</span></p>
          </div>

          <div className="mb-6">
            <p className="text-sm font-bold text-gray-700 uppercase tracking-wider mb-1">2. Upload Screenshot</p>
            <p className="text-[11px] text-gray-500 mb-2">Make sure the payment date and time are clearly visible.</p>

            {errorMessage && (
              <div className="mb-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
                <span>{errorMessage}</span>
              </div>
            )}

            {!preview ? (
              <div
                onClick={() => !verifying && fileInputRef.current?.click()}
                className="border-2 border-dashed border-gray-300 rounded-xl p-8 text-center cursor-pointer hover:bg-gray-50 transition hover:border-emerald-400"
              >
                {verifying ? (
                  <>
                    <Loader2 className="w-8 h-8 text-emerald-600 mx-auto mb-2 animate-spin" />
                    <p className="text-sm font-bold text-gray-700">Verifying screenshot...</p>
                  </>
                ) : (
                  <>
                    <Upload className="w-8 h-8 text-gray-400 mx-auto mb-2" />
                    <p className="text-sm font-bold text-gray-600">Tap to upload payment screenshot</p>
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <img src={preview} alt="Preview" className="w-full h-48 object-cover rounded-xl border border-gray-200" />
                  <button
                    onClick={() => resetSelection(null)}
                    className="absolute top-2 right-2 bg-black/50 hover:bg-black/70 text-white p-1.5 rounded-full backdrop-blur-sm"
                    title="Remove screenshot"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {verifying && (
                  <div className="p-2.5 rounded-lg bg-gray-100 text-gray-700 text-xs font-semibold flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-600 shrink-0" />
                    <span>Checking payment screenshot...</span>
                  </div>
                )}

                {!verifying && verificationState === 'verified' && (
                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      Payment screenshot verified{verifiedUtr ? ` (Ref: ${verifiedUtr})` : ''}.
                    </span>
                  </div>
                )}

                {!verifying && verificationState === 'fallback' && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
                    Auto-verification is temporarily unavailable. You can still submit this screenshot for organizer review.
                  </div>
                )}
              </div>
            )}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              ref={fileInputRef}
              onChange={handleFileChange}
            />
          </div>

          <button
            onClick={handleUpload}
            disabled={!preview || verifying || uploading || payingCash}
            className="w-full bg-gray-900 hover:bg-black text-white font-bold py-4 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition"
          >
            {uploading ? (
              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
            ) : (
              <>
                <CheckCircle className="w-5 h-5" />
                Verify & Join Match
              </>
            )}
          </button>

          {allowCashPayment && onPayCash && (
            <div className="mt-4">
              <div className="flex items-center gap-3 mb-3">
                <div className="flex-1 h-px bg-gray-200" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">or</span>
                <div className="flex-1 h-px bg-gray-200" />
              </div>
              <button
                onClick={async () => {
                  setPayingCash(true);
                  try {
                    await onPayCash();
                  } finally {
                    setPayingCash(false);
                  }
                }}
                disabled={verifying || uploading || payingCash}
                className="w-full bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-bold py-3.5 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition"
              >
                {payingCash ? (
                  <div className="w-5 h-5 border-2 border-amber-700 border-t-transparent rounded-full animate-spin"></div>
                ) : (
                  <>
                    <Banknote className="w-5 h-5" />
                    Pay Cash Later (Join as Pending)
                  </>
                )}
              </button>
              <p className="text-[11px] text-gray-500 text-center mt-2">
                Approved for cash payment. Your spot will stay <span className="font-bold text-amber-700">Pending</span> until you pay cash.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
