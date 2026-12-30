import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { QrCode, X, RefreshCw, AlertTriangle } from 'lucide-react';

export function parseQrPayload(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { questionId: '', round: null, roundMismatch: false };
  try {
    const parsed = JSON.parse(text);
    const qId = String(parsed?.questionId || '').trim().toUpperCase();
    const match = qId.match(/^THIRAN-R([123])-\d{3}$/);
    if (match) {
      const idRound = Number(match[1]);
      const payloadRound = parsed?.round !== undefined ? Number(parsed.round) : idRound;
      return {
        questionId: qId,
        round: idRound,
        roundMismatch: Number.isFinite(payloadRound) && payloadRound !== idRound,
      };
    }
  } catch {
    // Plain text fallback
  }
  const m = text.toUpperCase().match(/THIRAN-R([123])-\d{3}/);
  if (m) {
    return { questionId: m[0], round: Number(m[1]), roundMismatch: false };
  }
  return { questionId: '', round: null, roundMismatch: false };
}

export function extractQuestionIdFromQr(rawText) {
  const parsed = parseQrPayload(rawText);
  return parsed.roundMismatch ? '' : parsed.questionId;
}

export default function QrScannerModal({ open, onClose, onDetected, busy = false, errorMessage = '' }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(null);
  const canvasRef = useRef(null);
  const lastDecodedRef = useRef('');

  const [cameras, setCameras] = useState([]);
  const [activeDeviceId, setActiveDeviceId] = useState('');
  const [camError, setCamError] = useState('');

  const stopStream = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const startCamera = useCallback(
    async (preferredDeviceId = '') => {
      setCamError('');
      lastDecodedRef.current = '';
      const isLocalhost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
      if (!window.isSecureContext && !isLocalhost) {
        setCamError('Camera requires an HTTPS connection on mobile browsers.');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamError('Camera API is not supported in this browser.');
        return;
      }

      stopStream();
      try {
        const video = preferredDeviceId
          ? { deviceId: { exact: preferredDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
        const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        const settings = track?.getSettings?.() || {};
        if (settings.deviceId) setActiveDeviceId(settings.deviceId);

        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        setCameras(devices.filter((d) => d.kind === 'videoinput'));

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        const scanFrame = () => {
          const vid = videoRef.current;
          if (!vid || vid.readyState < 2) {
            rafRef.current = requestAnimationFrame(scanFrame);
            return;
          }
          const vw = vid.videoWidth || 640;
          const vh = vid.videoHeight || 480;
          if (!canvasRef.current) canvasRef.current = document.createElement('canvas');
          const canvas = canvasRef.current;
          canvas.width = vw;
          canvas.height = vh;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(vid, 0, 0, vw, vh);
          const img = ctx.getImageData(0, 0, vw, vh);
          const code = jsQR(img.data, vw, vh, { inversionAttempts: 'attemptBoth' });
          if (code?.data && code.data !== lastDecodedRef.current) {
            lastDecodedRef.current = code.data;
            const parsed = parseQrPayload(code.data);
            const qId = parsed.roundMismatch ? '' : parsed.questionId;
            onDetected?.(qId, code.data, parsed);
            return;
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };
        rafRef.current = requestAnimationFrame(scanFrame);
      } catch (err) {
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          setCamError('Camera permission denied. Allow camera access and retry.');
        } else if (err.name === 'NotFoundError') {
          setCamError('No camera device found on this device.');
        } else {
          setCamError(`Camera error: ${err.message}`);
        }
      }
    },
    [onDetected, stopStream]
  );

  useEffect(() => {
    const handleHide = () => {
      if (document.hidden) stopStream();
    };
    document.addEventListener('visibilitychange', handleHide);
    window.addEventListener('pagehide', stopStream);
    if (open) {
      startCamera();
    } else {
      stopStream();
    }
    return () => {
      document.removeEventListener('visibilitychange', handleHide);
      window.removeEventListener('pagehide', stopStream);
      stopStream();
    };
  }, [open, startCamera, stopStream]);

  if (!open) return null;

  const handleSwitchCamera = () => {
    if (cameras.length < 2) return;
    const idx = cameras.findIndex((c) => c.deviceId === activeDeviceId);
    const next = cameras[(idx + 1) % cameras.length];
    startCamera(next.deviceId);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-4">
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-blue-600 dark:text-cyan-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Scan Answer Sheet QR</h3>
          </div>
          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose?.();
            }}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          Point the camera at the QR code printed on the THIRAN 2027 answer sheet to open the participant&apos;s details and submissions.
        </p>

        {camError && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{camError}</span>
          </div>
        )}

        {errorMessage && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => startCamera(activeDeviceId)}
              className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-[4/3] border border-slate-700">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className="w-full h-full object-cover"
          />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="w-44 h-44 rounded-2xl border-2 border-cyan-400/80 shadow-[0_0_0_9999px_rgba(2,6,23,0.35)]" />
          </div>
          {busy && (
            <div className="absolute inset-0 bg-slate-950/60 flex items-center justify-center text-xs font-semibold text-white">
              Looking up participant record...
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          {cameras.length > 1 ? (
            <button
              type="button"
              onClick={handleSwitchCamera}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Switch Camera
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose?.();
            }}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
