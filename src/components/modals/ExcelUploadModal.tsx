import React, { useRef, useState } from 'react';
import { Upload, FileSpreadsheet, ArrowRight } from 'lucide-react';
import { afterPaint } from '../../utils/afterPaint';
import { toXlsx } from '../../utils/attendanceSheet';
import { matchStudents, readShortlist, type Shortlist, type ShortlistField } from '../../utils/shortlist';
import type { SavedSheet } from '../../lib/api';

interface ExcelUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (shortlist: Shortlist, sheet: SavedSheet) => void;
}

const MAX_FILE_BYTES = 3_000_000;
const FIELD_NAMES: [ShortlistField, string][] = [
  ['name', 'Name'], ['sap', 'SAP ID'], ['id', 'ID'], ['email', 'Email'], ['phone', 'Phone'], ['branch', 'Branch'],
];

export const ExcelUploadModal: React.FC<ExcelUploadModalProps> = ({ isOpen, onClose, onSave }) => {
  const [result, setResult] = useState<{ shortlist: Shortlist; sheet: SavedSheet; people: number } | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;

    setError(null);
    setIsProcessing(true);
    try {
      const original = new Uint8Array(await file.arrayBuffer());
      await new Promise<void>((resolve) => afterPaint(resolve));
      const xlsx = toXlsx(original);
      const shortlist = readShortlist(xlsx);
      // Saving an empty list would remove everyone already on the shortlist.
      if (!shortlist) {
        setError(`No candidates found in ${file.name}. Check that it is the shortlist, with a heading row and one candidate per row.`);
      } else if (xlsx.length > MAX_FILE_BYTES) {
        setError(`${file.name} is too large. The limit is 3 MB.`);
      } else {
        setResult({ shortlist, sheet: { fileName: file.name, file: xlsx }, people: matchStudents(shortlist.rows, []).listed.length });
      }
    } catch {
      setError(`Could not read ${file.name}. Check that it is an Excel or CSV file and try again.`);
    } finally {
      setIsProcessing(false);
      input.value = ''; // so the same file can be chosen again
    }
  };

  const save = () => {
    if (!result || isSaving) return;
    setIsSaving(true);
    afterPaint(() => {
      setResult(null);
      setIsSaving(false);
      onSave(result.shortlist, result.sheet);
    });
  };

  const shownFields = FIELD_NAMES.filter(([field]) => result?.shortlist.columns[field]);

  return (
    <div className="fixed inset-0 bg-slate-950/60 flex items-center justify-center p-4 z-50 select-none">
      <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl space-y-6 border border-slate-100 animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center font-bold">
              <FileSpreadsheet className="w-5 h-5 text-amber-600" />
            </div>
            <div>
              <h3 className="text-lg font-extrabold text-slate-900 leading-tight">
                Upload shortlist
              </h3>
              <p className="text-xs text-slate-500">The company's sheet is kept as it is. Links and attendance are added to it.</p>
            </div>
          </div>

          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 font-bold text-sm">
            ✕
          </button>
        </div>

        {!result ? (
          <div className="border-2 border-dashed border-slate-200 rounded-3xl p-8 text-center space-y-4 hover:border-amber-400 transition-colors bg-slate-50/50">
            <Upload className="w-10 h-10 text-amber-500 mx-auto" />
            <div>
              <p className="text-sm font-bold text-slate-800">
                Choose the company's shortlist (.xlsx, .xls or .csv)
              </p>
              <p className="text-xs text-slate-400 mt-1">
                It needs a heading row with at least a name, email or SAP ID column.
              </p>
            </div>

            <button
              disabled={isProcessing}
              onClick={() => afterPaint(() => fileInput.current?.click())}
              className="inline-flex items-center bg-[#0B132B] hover:bg-slate-800 text-white text-xs font-bold px-5 py-2.5 rounded-xl shadow-sm cursor-pointer disabled:opacity-60"
            >
              {isProcessing ? 'Reading the file…' : 'Choose file'}
            </button>
            <input ref={fileInput} type="file" accept=".xlsx, .xls, .csv" onChange={(e) => void handleFileUpload(e)} className="hidden" />
            {error && <p role="alert" className="text-xs font-bold text-rose-700">{error}</p>}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 text-xs flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <span className="font-bold text-slate-800">{result.sheet.fileName}</span>
              </div>
              <span className="bg-slate-200 text-slate-700 px-2.5 py-1 rounded-full font-bold">
                {result.people} candidates
              </span>
            </div>

            {result.people < result.shortlist.rows.length && (
              <p role="alert" className="text-xs font-bold text-rose-700">
                {result.shortlist.rows.length} rows, but only {result.people} different people: some rows have the same email or ID. Check the sheet if that is not intended.
              </p>
            )}

            <div className="text-xs text-slate-600 space-y-2">
              <p>Check that the columns are right. These are the first candidates in the sheet.</p>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left">
                  <thead className="bg-slate-50">
                    <tr>
                      {shownFields.map(([field, label]) => (
                        <th key={field} className="p-2 font-bold text-slate-900">
                          {label}
                          <div className="font-normal text-slate-500">from "{result.shortlist.columns[field]?.heading}"</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.shortlist.rows.slice(0, 3).map((row) => (
                      <tr key={row.row} className="border-t border-slate-100">
                        {shownFields.map(([field]) => <td key={field} className="p-2">{row[field as 'name']}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>After you save, the same sheet downloads with each candidate's attendance link added.</p>
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => setResult(null)}
                  className="px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Upload Different File
                </button>
                <button
                  disabled={isSaving}
                  onClick={save}
                  className="disabled:opacity-60 inline-flex items-center space-x-2 bg-[#0B132B] hover:bg-slate-800 text-white text-xs font-bold px-5 py-2.5 rounded-xl shadow-md transition-all cursor-pointer"
                >
                  <span>{isSaving ? 'Saving…' : 'Save shortlist'}</span>
                  <ArrowRight className="w-4 h-4 text-amber-400" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
