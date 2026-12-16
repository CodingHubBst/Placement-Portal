import React, { useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { createPortal } from 'react-dom';
import { Download, QrCode, RefreshCw } from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import type { Round } from '../../types';
import { downloadQrPoster, roundTitle } from '../../utils/qrPoster';

interface RoundQRControlModalProps {
  round: Round;
  onClose: () => void;
}

const RoundQRControlModal: React.FC<RoundQRControlModalProps> = ({ round, onClose }) => {
  const { regenerateQR } = usePortal();
  const qrRef = useRef<SVGSVGElement>(null);
  const [error, setError] = useState<string | null>(null);

  const download = async () => {
    setError(null);
    try {
      if (qrRef.current) await downloadQrPoster(qrRef.current, round);
    } catch (e) {
      setError(`${(e as Error).message}. Try again.`);
    }
  };

  const regenerate = () => {
    if (window.confirm('Make a new QR code? Posters you have already printed will stop working.')) regenerateQR(round.id);
  };

  return (
    <div className="fixed inset-0 bg-slate-950/60 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-lg font-extrabold text-slate-900">Venue QR code</h3>
          <button aria-label="Close" onClick={onClose} className="text-slate-500 hover:text-slate-700 font-bold text-sm cursor-pointer">✕</button>
        </div>

        <div className="max-w-72 mx-auto rounded-2xl border border-slate-200 p-4 text-center">
          <div className="text-xl font-extrabold text-slate-900">{round.companyName}</div>
          <div className="text-sm font-bold text-amber-700">{roundTitle(round)}</div>
          <QRCodeSVG ref={qrRef} id="round-qr-svg" value={round.qrToken} size={256} level="H" marginSize={4} className="w-full h-auto" />
        </div>

        <p className="text-xs text-slate-600">
          Print this one page for every venue. The same code works at all of them.
        </p>

        <div className="space-y-2">
          <button onClick={() => void download()} className="w-full inline-flex items-center justify-center gap-2 bg-[#0B132B] hover:bg-slate-800 text-white text-sm font-bold py-2.5 px-3 rounded-xl cursor-pointer">
            <Download className="w-4 h-4 text-amber-400" /> Download QR
          </button>
          <button onClick={regenerate} className="w-full inline-flex items-center justify-center gap-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-900 text-sm font-bold py-2.5 rounded-xl cursor-pointer">
            <RefreshCw className="w-4 h-4" /> Make a new QR code
          </button>
        </div>
        {error && <p role="alert" className="text-xs font-bold text-rose-700">{error}</p>}
      </div>
    </div>
  );
};

/** Keeps its own state and opens outside the page, so a click does not redraw the round's whole candidate list. */
export const VenueQrButton: React.FC<{ round: Round }> = ({ round }) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="inline-flex items-center space-x-2 bg-[#0B132B] hover:bg-slate-800 text-white text-xs font-bold px-4 py-2.5 rounded-xl cursor-pointer"
      >
        <QrCode className="w-4 h-4 text-amber-400" />
        <span>Show venue QR</span>
      </button>
      {isOpen && createPortal(<RoundQRControlModal round={round} onClose={() => setIsOpen(false)} />, document.body)}
    </>
  );
};
