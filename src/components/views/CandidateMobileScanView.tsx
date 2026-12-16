import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Camera, X } from 'lucide-react';
import confetti from 'canvas-confetti';
import jsQR from 'jsqr';
import { errorText, post, RejectedError } from '../../lib/api';
import { currentPosition, type Position } from '../../utils/location';

interface Scan {
  studentName: string;
  sapId: string;
  companyName: string;
  roundName: string;
  present: boolean;
  /** This round only accepts scans made near the venue. */
  needsLocation: boolean;
  /** This round only accepts scans from the venue Wi-Fi, and the phone is not on it. */
  wrongNetwork: boolean;
  /** The connection the server sees this phone on. */
  network: string | null;
}

/** Opened from a student's private link, without signing in. The server checks both the link and the QR code. */
export const CandidateMobileScanView: React.FC<{ token: string }> = ({ token }) => {
  const [scan, setScan] = useState<Scan | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cameraStatus, setCameraStatus] = useState<'STARTING' | 'ACTIVE' | 'ERROR'>('STARTING');
  const [networkChecks, setNetworkChecks] = useState(0);
  const [locationError, setLocationError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const found = await post<Scan>('/api/scan', { token });
        // A check that started before the scan was saved must not undo it.
        if (active) setScan((prev) => (prev?.present ? prev : found));
      } catch (error) {
        if (!active) return;
        setLinkError(errorText(error));
        if (!(error instanceof RejectedError)) timer = setTimeout(load, 3000);
      }
    };
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [token, networkChecks]);

  const needsLocation = scan?.needsLocation === true && !scan.present;

  const locate = useCallback(async (): Promise<Position | null> => {
    try {
      const position = await currentPosition();
      setLocationError(null);
      return position;
    } catch (error) {
      setLocationError((error as Error).message);
      return null;
    }
  }, []);

  // Ask early, so the permission question does not appear in the middle of scanning.
  useEffect(() => {
    if (needsLocation) void locate();
  }, [needsLocation, locate]);

  // Notices by itself when the phone changes Wi-Fi, or when the SPR allows its network.
  const wrongNetwork = scan?.wrongNetwork === true && !scan.present;
  useEffect(() => {
    if (!wrongNetwork) return;
    const recheck = () => !document.hidden && setNetworkChecks((n) => n + 1);
    const timer = setInterval(recheck, 4000);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [wrongNetwork]);

  /** Returns true once the server has recorded the attendance. */
  const submit = useCallback(
    async (qr: string) => {
      setNotice('Saving attendance…');
      try {
        let location: Position | null = null;
        if (needsLocation) {
          location = await locate();
          if (!location) {
            setNotice(null);
            return false;
          }
        }
        setScan(await post<Scan>('/api/scan', { token, qr, location }));
        confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
        return true;
      } catch (error) {
        setNotice(`${errorText(error)}.`);
        return false;
      }
    },
    [token, needsLocation, locate]
  );

  const isPresent = scan?.present ?? false;
  const needsCamera = scan !== null && !isPresent;

  // Real-time camera scanning via jsQR
  useEffect(() => {
    if (!needsCamera) return;
    let active = true;
    let frame = 0;
    let stream: MediaStream | null = null;
    let checking = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const scanFrame = () => {
      if (!active) return;
      const video = videoRef.current;
      if (ctx && video && !checking && video.readyState === video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' });
        if (code?.data) {
          checking = true;
          // After a wrong code or a failed save, wait a moment and keep scanning.
          void submit(code.data).then((saved) => {
            if (!saved) setTimeout(() => (checking = false), 1500);
          });
        }
      }
      frame = requestAnimationFrame(scanFrame);
    };

    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 640 } } })
      .then((opened) => {
        if (!active || !videoRef.current) {
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = opened;
        videoRef.current.srcObject = opened;
        setCameraStatus('ACTIVE');
        frame = requestAnimationFrame(scanFrame);
      })
      .catch(() => active && setCameraStatus('ERROR'));
    if (!navigator.mediaDevices) setCameraStatus('ERROR');

    return () => {
      active = false;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [needsCamera, submit]);

  return (
    <div className="min-h-screen w-full bg-[#EEF2F6] flex flex-col items-center justify-center p-4 font-sans select-none relative overflow-hidden">
      {/* Background Geometric Pattern Tiles */}
      <div className="absolute inset-0 opacity-40 pointer-events-none bg-[radial-gradient(#CBD5E1_1.5px,transparent_1.5px)] [background-size:20px_20px]" />

      <div className="relative w-full max-w-sm mx-auto my-auto">
        {!scan ? (
          <div className="bg-white rounded-3xl p-6 md:p-8 shadow-2xl border border-slate-100/80 space-y-4 text-center">
            {linkError && <X className="w-8 h-8 text-rose-600 mx-auto" />}
            <p role="status" className="text-sm text-slate-700">
              {linkError ? `${linkError}. If this keeps happening, ask the SPR at the venue.` : 'Opening your attendance link…'}
            </p>
          </div>
        ) : !isPresent ? (
          /* Screenshot 1: Camera Scanning Mode (NO manual button) */
          <div className="bg-white rounded-3xl p-6 md:p-8 shadow-2xl border border-slate-100/80 space-y-4 animate-in fade-in duration-200">
            <div>
              <h2 className="text-2xl font-serif font-normal text-[#1E2B3C] tracking-tight mb-2">
                Placement process
              </h2>
              <p className="text-xs text-slate-600 font-sans leading-relaxed">
                Hello <strong className="text-slate-900 font-semibold">{scan.studentName}</strong>. Point your camera at the QR code at the venue to mark attendance for {scan.companyName}, {scan.roundName}.
              </p>
            </div>

            {/* Video Camera Container Frame */}
            <div className="relative w-full aspect-square bg-[#0F172A] rounded-2xl overflow-hidden border border-slate-200 shadow-inner flex items-center justify-center my-4">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />

              {/* Viewfinder Target Box Overlay */}
              <div className="absolute inset-10 border border-dashed border-white/60 rounded-xl pointer-events-none flex items-center justify-center">
                <div className="w-12 h-0.5 bg-amber-400/80 animate-pulse" />
              </div>

              {cameraStatus === 'STARTING' && (
                <div className="absolute inset-0 bg-slate-950/80 flex items-center justify-center">
                  <span className="text-xs text-slate-300 font-serif italic animate-pulse">
                    Starting camera...
                  </span>
                </div>
              )}

              {cameraStatus === 'ERROR' && (
                <div className="absolute inset-0 bg-slate-900 p-4 flex flex-col items-center justify-center text-center space-y-2">
                  <Camera className="w-8 h-8 text-amber-400 opacity-80" />
                  <p className="text-xs text-slate-300">Allow camera permission to scan venue Security QR Code.</p>
                </div>
              )}
            </div>

            {wrongNetwork && (
              <div role="alert" className="text-xs font-medium text-rose-700 space-y-1">
                <p>Your phone is not on the venue network{scan.network && ` (it is on ${scan.network})`}. Connect to the venue Wi-Fi, and turn off mobile data, VPN and iCloud Private Relay.</p>
                <p>Already connected? Scan the QR code anyway, then ask the SPR or officer to allow your phone.</p>
              </div>
            )}

            {needsLocation && (
              <div className={`text-xs font-medium ${locationError ? 'text-rose-700' : 'text-slate-600'}`}>
                {locationError ?? 'Your location is checked once, to confirm you are at the venue.'}
                {locationError && <button onClick={() => void locate()} className="block mt-1 font-bold underline cursor-pointer">Try again</button>}
              </div>
            )}

            <p role="status" className="text-xs font-medium text-slate-600 text-left">
              {notice ?? (cameraStatus === 'ACTIVE' ? 'Looking for the QR code…' : cameraStatus === 'ERROR' ? 'The camera is not available. You can also ask the SPR on duty to mark you present.' : 'Starting camera…')}
            </p>
          </div>
        ) : (
          /* Screenshot 2: Already Marked / Attendance Confirmation Mode */
          <div className="bg-white rounded-3xl p-6 md:p-8 shadow-2xl border border-slate-100/80 space-y-6 text-center animate-in fade-in zoom-in-95 duration-200">
            <div className="text-left border-b border-slate-100 pb-4">
              <h2 className="text-2xl font-serif font-normal text-[#1E2B3C] tracking-tight mb-1">
                Placement process
              </h2>
              <p className="text-xs text-slate-500 font-sans">
                Attendance confirmation
              </p>
            </div>

            {/* Ticket Badge & Icon */}
            <div className="py-2 space-y-4">
              <div className="w-14 h-14 rounded-full bg-[#B38728] text-white flex items-center justify-center mx-auto shadow-sm">
                <Check className="w-8 h-8 stroke-[3]" />
              </div>

              <h3 className="text-xl font-serif font-normal text-[#1E2B3C]">
                You are marked present
              </h3>
            </div>

            {/* Lime Green Banner */}
            <div className="w-full bg-[#20F090] text-slate-950 font-extrabold text-xs py-3.5 px-4 rounded-2xl shadow-xs leading-snug">
              ✓ Attendance verified for {scan.studentName} ({scan.sapId}), {scan.companyName}
            </div>
          </div>
        )}
      </div>

      {/* Footer Branding */}
      <div className="mt-8 text-[11px] text-slate-400 font-sans tracking-wide">
        UPES Placement Cell · Mobile Attendance System
      </div>
    </div>
  );
};
