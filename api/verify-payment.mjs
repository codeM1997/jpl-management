const DEFAULT_GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3.5-flash-lite'];
const MAX_BASE64_LENGTH = 4 * 1024 * 1024;
const GEMINI_TIMEOUT_MS = 8000;
const CLOCK_SKEW_BUFFER_MS = 2 * 60 * 1000;

function formatIST(ms) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(ms));
}

function parseTransactionTimestamp(rawIso) {
  if (!rawIso || typeof rawIso !== 'string') return null;
  const trimmed = rawIso.trim();
  // Require both date AND time (reject date-only strings)
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) return null;
  // Assume IST (+05:30) if Gemini omitted a timezone offset
  const hasOffset = /([Zz]|[+-]\d{2}:\d{2})$/.test(trimmed);
  const parsed = Date.parse(hasOffset ? trimmed : `${trimmed}+05:30`);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseDataUrl(dataUrl) {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) return null;

  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  return { mimeType, base64Data: match[2] };
}

function buildPrompt(expectedAmount, payeeName, upiId) {
  const payeeDetails = [
    payeeName ? `Expected payee name: "${payeeName}"` : null,
    upiId ? `Expected UPI ID: "${upiId}"` : null
  ]
    .filter(Boolean)
    .join('\n');

  return [
    'You are verifying a payment screenshot uploaded to join a football match.',
    `Expected amount: ₹${expectedAmount}`,
    payeeDetails || 'No payee details provided.',
    '',
    'Inspect the image carefully and evaluate:',
    '1. isPaymentScreenshot: true ONLY if this is an actual completed payment receipt / UPI transaction confirmation screen (e.g. GPay, PhonePe, Paytm, BHIM, CRED, banking app, or a clear photo of such a screen). Set false for random photos, memes, selfies, chats, blank screens, QR code scan screens, unpaid checkout/PIN screens, or screenshots of the football app itself.',
    '2. isSuccessful: true ONLY if the transaction status is clearly successful/completed/paid. Set false if it shows Failed, Pending, Processing, Declined, or Cancelled.',
    `3. amountMatches: true if the paid amount equals ${expectedAmount} (ignoring currency symbols like ₹, Rs, INR and .00 decimals). Set false if a different amount is shown or no amount is visible.`,
    '4. payeeMatches: Set false ONLY if a clearly unrelated recipient/merchant (e.g. Swiggy, Zomato, Amazon, or a completely different person/UPI ID) is shown. Set true if the payee name or UPI ID matches (including partial/masked UPI IDs or bank-registered name variations) or if recipient details are not shown on the receipt.',
    '5. detectedAmount: Numeric amount shown on the screenshot if readable, otherwise null.',
    '6. utr: Extract the UPI Ref / UTR / Transaction Reference ID (usually 12 digits or alphanumeric ID) if visible, otherwise null.',
    '7. transactionDateTime: Extract the PAYMENT RECEIPT transaction date AND time (do NOT use the phone top status bar clock). Return an ISO 8601 string with IST offset "+05:30" (e.g. "2026-12-24T15:05:00+05:30") ONLY if BOTH the date and time of the transaction are clearly readable on the receipt. If date or time is missing, cropped, blurred, or unreadable, return null.',
    '8. transactionDateTimeText: Exact readable date/time text shown on the receipt if visible, otherwise null.',
    '9. reason: If any check fails, provide a concise, friendly 1-sentence reason for the user (e.g. "This does not look like a payment confirmation screenshot." or "Screenshot shows ₹100 instead of ₹300."). If all checks pass, set "Payment verified."'
  ].join('\n');
}

function parseBody(rawBody) {
  if (!rawBody) return null;
  if (typeof rawBody === 'string') {
    try {
      return JSON.parse(rawBody);
    } catch {
      return null;
    }
  }
  return rawBody;
}

/**
 * Vercel serverless endpoint that verifies uploaded UPI payment screenshots
 * using the free-tier Gemini Vision API without exposing the API key to clients.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ status: 'unavailable', reason: 'Method not allowed.' });
    return;
  }

  const body = parseBody(req.body);
  if (!body?.imageDataUrl || typeof body.imageDataUrl !== 'string') {
    res.status(400).json({ status: 'rejected', reason: 'Invalid image upload.' });
    return;
  }

  const parsedImage = parseDataUrl(body.imageDataUrl);
  if (!parsedImage || parsedImage.base64Data.length > MAX_BASE64_LENGTH) {
    res.status(400).json({ status: 'rejected', reason: 'Unsupported or oversized image format.' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    // Allow client fallback when Gemini is not configured yet
    res.status(200).json({ status: 'unavailable', reason: 'Verification service not configured.' });
    return;
  }

  const expectedAmount = typeof body.expectedAmount === 'number' && body.expectedAmount > 0 ? body.expectedAmount : 0;
  const matchCreatedAtMs =
    typeof body.matchCreatedAt === 'string' && Number.isFinite(Date.parse(body.matchCreatedAt))
      ? Date.parse(body.matchCreatedAt)
      : null;
  const candidateModels = Array.from(
    new Set([process.env.GEMINI_MODEL, ...DEFAULT_GEMINI_MODELS].filter(Boolean))
  );

  const requestPayload = JSON.stringify({
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: parsedImage.mimeType,
              data: parsedImage.base64Data
            }
          },
          {
            text: buildPrompt(expectedAmount, body.payeeName, body.upiId)
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          isPaymentScreenshot: { type: 'BOOLEAN' },
          isSuccessful: { type: 'BOOLEAN' },
          amountMatches: { type: 'BOOLEAN' },
          payeeMatches: { type: 'BOOLEAN' },
          detectedAmount: { type: 'NUMBER', nullable: true },
          utr: { type: 'STRING', nullable: true },
          transactionDateTime: { type: 'STRING', nullable: true },
          transactionDateTimeText: { type: 'STRING', nullable: true },
          reason: { type: 'STRING' }
        },
        required: ['isPaymentScreenshot', 'isSuccessful', 'amountMatches', 'payeeMatches', 'reason']
      }
    }
  });

  let lastStatus = 0;

  for (const model of candidateModels) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      const geminiResponse = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
        body: requestPayload
      });

      if (!geminiResponse.ok) {
        lastStatus = geminiResponse.status;
        // Stop early on auth/bad-request errors; otherwise try the next free-tier model
        if (geminiResponse.status === 400 || geminiResponse.status === 401 || geminiResponse.status === 403) {
          break;
        }
        continue;
      }

      const payload = await geminiResponse.json();
      const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        continue;
      }

      const assessment = JSON.parse(rawText);
      const cleanUtr = assessment.utr ? assessment.utr.trim().replace(/\s+/g, '') : null;
      const transactionTimeMs = parseTransactionTimestamp(assessment.transactionDateTime);
      const details = {
        model,
        isPaymentScreenshot: assessment.isPaymentScreenshot,
        isSuccessful: assessment.isSuccessful,
        amountMatches: assessment.amountMatches,
        payeeMatches: assessment.payeeMatches,
        detectedAmount: assessment.detectedAmount ?? null,
        transactionDateTime: assessment.transactionDateTime ?? null,
        transactionDateTimeText: assessment.transactionDateTimeText ?? null
      };

      if (!assessment.isPaymentScreenshot) {
        res.status(200).json({
          status: 'rejected',
          reason: assessment.reason || 'This does not appear to be a valid payment confirmation screenshot.',
          details
        });
        return;
      }

      if (!assessment.isSuccessful) {
        res.status(200).json({
          status: 'rejected',
          reason: assessment.reason || 'The screenshot does not show a completed/successful payment.',
          details
        });
        return;
      }

      if (expectedAmount > 0 && !assessment.amountMatches) {
        res.status(200).json({
          status: 'rejected',
          reason: assessment.reason || `The payment amount does not match ₹${expectedAmount}.`,
          details
        });
        return;
      }

      if (!assessment.payeeMatches) {
        res.status(200).json({
          status: 'rejected',
          reason: assessment.reason || 'The payment recipient does not match the match payee.',
          details
        });
        return;
      }

      if (transactionTimeMs === null) {
        res.status(200).json({
          status: 'rejected',
          reason: 'Payment timestamp is not visible or unreadable in this screenshot. Please upload a screenshot that clearly shows the payment date and time.',
          details
        });
        return;
      }

      if (matchCreatedAtMs !== null && transactionTimeMs < matchCreatedAtMs - CLOCK_SKEW_BUFFER_MS) {
        res.status(200).json({
          status: 'rejected',
          reason: `Payment screenshot timestamp (${formatIST(transactionTimeMs)}) is before this match was created (${formatIST(matchCreatedAtMs)}). Please upload a payment made after the match was posted.`,
          details
        });
        return;
      }

      res.status(200).json({
        status: 'verified',
        utr: cleanUtr || null,
        reason: assessment.reason || 'Payment screenshot verified.',
        details
      });
      return;
    } catch {
      // Timeout or parse error on this model; try next candidate
      continue;
    }
  }

  res.status(200).json({
    status: 'unavailable',
    reason: lastStatus
      ? `Verification service temporarily unavailable (${lastStatus}).`
      : 'Could not reach verification service.'
  });
}
