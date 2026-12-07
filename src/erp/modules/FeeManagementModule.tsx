import React, { useMemo, useRef, useState } from 'react';
import { Banknote, Download, Plus, Printer, Receipt, Settings2, Trash2 } from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, numberToBanglaWords, numberToEnglishWords, tr } from '../i18n';
import { recordErpAudit } from '../security';
import { exportElementsToPdf, exportRowsToExcel, exportRowsToPdf } from '../services/erpExportService';
import {
  ErpLanguage,
  ErpUserRole,
  FeeCategoryRecord,
  FeePaymentItem,
  FeePaymentRecord,
  SchoolProfile,
  StudentRecord,
} from '../types';

interface FeeManagementModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  students: StudentRecord[];
  feeCategories: FeeCategoryRecord[];
  feePayments: FeePaymentRecord[];
  academicYear: string;
  currentUsername: string;
  currentRole: ErpUserRole;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const FeeManagementModule: React.FC<FeeManagementModuleProps> = ({
  lang,
  profile,
  students,
  feeCategories,
  feePayments,
  academicYear,
  currentUsername,
  currentRole,
  onChanged,
  onNotice,
}) => {
  const [activeTab, setActiveTab] = useState<'collect' | 'receipts' | 'reports' | 'categories'>('collect');
  const [selectedStudentId, setSelectedStudentId] = useState(students[0]?.id || '');
  const [studentSearch, setStudentSearch] = useState('');
  const [monthLabel, setMonthLabel] = useState(() => new Date().toISOString().slice(0, 7));
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedCatAmounts, setSelectedCatAmounts] = useState<Record<string, number>>({});
  const [discount, setDiscount] = useState(0);
  const [scholarshipDeduction, setScholarshipDeduction] = useState(0);
  const [paidNow, setPaidNow] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<FeePaymentRecord['paymentMethod']>('Cash');
  const [notes, setNotes] = useState('');
  const [previewReceipt, setPreviewReceipt] = useState<FeePaymentRecord | null>(null);
  const [reportFilterDate, setReportFilterDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reportFilterMonth, setReportFilterMonth] = useState(() => new Date().toISOString().slice(0, 7));

  const [newCatForm, setNewCatForm] = useState<{
    name: string;
    nameBn: string;
    type: FeeCategoryRecord['type'];
    defaultAmount: number;
    isMonthly: boolean;
  }>({
    name: '',
    nameBn: '',
    type: 'Custom',
    defaultAmount: 500,
    isMonthly: false,
  });

  const receiptRef = useRef<HTMLDivElement>(null);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return students.filter(
      s =>
        s.status === 'Active' &&
        (!q ||
          s.nameEn.toLowerCase().includes(q) ||
          s.nameBn.toLowerCase().includes(q) ||
          s.admissionNo.toLowerCase().includes(q) ||
          s.rollNumber.toLowerCase().includes(q))
    );
  }, [students, studentSearch]);

  const activeStudent = students.find(s => s.id === selectedStudentId) || filteredStudents[0];

  const selectedItems: FeePaymentItem[] = useMemo(() => {
    return feeCategories
      .filter(cat => (selectedCatAmounts[cat.id] ?? 0) > 0)
      .map(cat => ({
        categoryId: cat.id,
        categoryName: lang === 'bn' ? cat.nameBn || cat.name : cat.name,
        amount: selectedCatAmounts[cat.id] ?? 0,
      }));
  }, [feeCategories, selectedCatAmounts, lang]);

  const subtotal = useMemo(() => selectedItems.reduce((s, i) => s + i.amount, 0), [selectedItems]);
  const totalPayable = Math.max(0, subtotal - discount - scholarshipDeduction);
  const actualPaid = paidNow === '' ? totalPayable : Math.max(0, Number(paidNow) || 0);
  const dueAmount = Math.max(0, totalPayable - actualPaid);

  const toggleCategory = (cat: FeeCategoryRecord) => {
    setSelectedCatAmounts(prev => {
      if (prev[cat.id] && prev[cat.id] > 0) {
        const copy = { ...prev };
        delete copy[cat.id];
        return copy;
      }
      const classAmt = activeStudent ? cat.classAmounts?.[activeStudent.className] : undefined;
      return { ...prev, [cat.id]: classAmt ?? cat.defaultAmount };
    });
  };

  const handleCollectFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStudent) {
      onNotice(tr(lang, 'অনুগ্রহ করে একজন শিক্ষার্থী নির্বাচন করুন।', 'Please select a student.'));
      return;
    }
    if (selectedItems.length === 0) {
      onNotice(tr(lang, 'কমপক্ষে একটি ফি খাত নির্বাচন করুন।', 'Select at least one fee category.'));
      return;
    }

    const receiptNo = `RCP-${new Date().getFullYear()}-${String(feePayments.length + 1001)}`;
    const record: FeePaymentRecord = {
      id: `fee-${Date.now()}`,
      receiptNo,
      studentId: activeStudent.id,
      studentName: lang === 'bn' ? activeStudent.nameBn || activeStudent.nameEn : activeStudent.nameEn,
      admissionNo: activeStudent.admissionNo,
      className: activeStudent.className,
      sectionName: activeStudent.sectionName,
      rollNumber: activeStudent.rollNumber,
      academicYear,
      paymentDate,
      monthLabel,
      items: selectedItems,
      subtotal,
      discount,
      scholarshipDeduction,
      totalPayable,
      totalPaid: actualPaid,
      dueAmount,
      paymentMethod,
      notes,
      collectedBy: currentUsername,
      createdAt: new Date().toISOString(),
    };

    await erpDb.feePayments.put(record);
    await recordErpAudit({
      actorUsername: currentUsername,
      actorRole: currentRole,
      action: 'create',
      module: 'fees',
      targetId: record.id,
      summary: `Collected BDT ${actualPaid} from ${activeStudent.nameEn} (${receiptNo})`,
    });
    setPreviewReceipt(record);
    setSelectedCatAmounts({});
    setDiscount(0);
    setScholarshipDeduction(0);
    setPaidNow('');
    setNotes('');
    onChanged();
    onNotice(tr(lang, `ফি আদায় সম্পন্ন (${receiptNo})।`, `Fee collected (${receiptNo}).`));
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatForm.name.trim()) return;
    await erpDb.feeCategories.put({
      id: `feecat-${Date.now()}`,
      name: newCatForm.name.trim(),
      nameBn: newCatForm.nameBn.trim() || newCatForm.name.trim(),
      type: newCatForm.type,
      defaultAmount: Number(newCatForm.defaultAmount) || 0,
      classAmounts: {},
      isMonthly: newCatForm.isMonthly,
    });
    setNewCatForm({ name: '', nameBn: '', type: 'Custom', defaultAmount: 500, isMonthly: false });
    onChanged();
    onNotice(tr(lang, 'নতুন ফি খাত যুক্ত হয়েছে।', 'Fee category added.'));
  };

  const handleDeleteCategory = async (id: string) => {
    await erpDb.feeCategories.delete(id);
    onChanged();
  };

  const dailyPayments = useMemo(
    () => feePayments.filter(p => p.paymentDate === reportFilterDate),
    [feePayments, reportFilterDate]
  );

  const monthlyPayments = useMemo(
    () => feePayments.filter(p => p.paymentDate.startsWith(reportFilterMonth)),
    [feePayments, reportFilterMonth]
  );

  const duePayments = useMemo(
    () => feePayments.filter(p => p.dueAmount > 0),
    [feePayments]
  );

  const renderReceiptCopy = (rec: FeePaymentRecord, copyTitle: string) => (
    <div className="border border-stone-400 rounded-lg p-4 bg-white text-slate-900 space-y-2.5 text-xs">
      <div className="flex items-start justify-between border-b border-stone-300 pb-2">
        <div className="flex items-center gap-2">
          {profile.logoDataUrl && (
            <img src={profile.logoDataUrl} alt="Logo" className="w-9 h-9 object-contain" />
          )}
          <div>
            <div className="font-bold text-sm text-emerald-900">
              {lang === 'bn' ? profile.nameBn : profile.nameEn}
            </div>
            <div className="text-[10px] text-slate-500">
              {lang === 'bn' ? profile.addressBn : profile.addressEn}
            </div>
          </div>
        </div>
        <div className="text-right">
          <div className="font-bold uppercase text-[11px] text-emerald-900">{copyTitle}</div>
          <div className="font-mono font-semibold">{rec.receiptNo}</div>
          <div className="text-[10px] text-slate-500 font-mono">{rec.paymentDate}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
        <div><strong>{tr(lang, 'শিক্ষার্থী:', 'Student:')}</strong> {rec.studentName}</div>
        <div><strong>{tr(lang, 'ভর্তি নং:', 'Admission No:')}</strong> <span className="font-mono">{rec.admissionNo}</span></div>
        <div><strong>{tr(lang, 'শ্রেণি ও শাখা:', 'Class / Sec:')}</strong> {rec.className} ({rec.sectionName})</div>
        <div><strong>{tr(lang, 'রোল / মাস:', 'Roll / Month:')}</strong> <span className="font-mono">{rec.rollNumber} · {rec.monthLabel}</span></div>
      </div>

      <table className="w-full border-collapse border border-stone-300 text-[11px]">
        <thead>
          <tr className="bg-stone-100">
            <th className="border border-stone-300 px-2 py-1 text-left">{tr(lang, 'ফি বিবরণ', 'Fee Description')}</th>
            <th className="border border-stone-300 px-2 py-1 text-right">{tr(lang, 'টাকা (BDT)', 'Amount')}</th>
          </tr>
        </thead>
        <tbody>
          {rec.items.map((it, idx) => (
            <tr key={idx}>
              <td className="border border-stone-300 px-2 py-1">{it.categoryName}</td>
              <td className="border border-stone-300 px-2 py-1 text-right font-mono tabular-nums">{it.amount}</td>
            </tr>
          ))}
          {rec.discount > 0 && (
            <tr>
              <td className="border border-stone-300 px-2 py-1">{tr(lang, 'ছাড় (Discount)', 'Discount')}</td>
              <td className="border border-stone-300 px-2 py-1 text-right font-mono tabular-nums">-{rec.discount}</td>
            </tr>
          )}
          {rec.scholarshipDeduction > 0 && (
            <tr>
              <td className="border border-stone-300 px-2 py-1">{tr(lang, 'বৃত্তি সমন্বয়', 'Scholarship')}</td>
              <td className="border border-stone-300 px-2 py-1 text-right font-mono tabular-nums">-{rec.scholarshipDeduction}</td>
            </tr>
          )}
          <tr className="font-bold bg-stone-50">
            <td className="border border-stone-300 px-2 py-1">{tr(lang, 'মোট পরিশোধিত', 'Total Paid')}</td>
            <td className="border border-stone-300 px-2 py-1 text-right font-mono tabular-nums">৳ {rec.totalPaid}</td>
          </tr>
          {rec.dueAmount > 0 && (
            <tr className="text-rose-700 font-semibold">
              <td className="border border-stone-300 px-2 py-1">{tr(lang, 'বকেয়া (Due)', 'Due Amount')}</td>
              <td className="border border-stone-300 px-2 py-1 text-right font-mono tabular-nums">৳ {rec.dueAmount}</td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="bg-stone-50 p-2 rounded border border-stone-200 text-[10.5px] space-y-0.5">
        <div><strong>কথায় (বাংলা):</strong> {numberToBanglaWords(rec.totalPaid)}</div>
        <div><strong>In Words (EN):</strong> {numberToEnglishWords(rec.totalPaid)}</div>
      </div>

      <div className="flex items-end justify-between pt-4 text-[10px]">
        <div>{tr(lang, 'আদায়কারী:', 'Collected By:')} {rec.collectedBy} ({rec.paymentMethod})</div>
        <div className="text-center">
          {profile.sealDataUrl && (
            <img src={profile.sealDataUrl} alt="Seal" className="h-7 mx-auto object-contain opacity-80" />
          )}
          <div className="border-t border-slate-500 px-4 pt-0.5 font-semibold">
            {tr(lang, 'হিসাবরক্ষক / অধ্যক্ষ', 'Accountant / Principal')}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Banknote className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'ফি ও বেতন ব্যবস্থাপনা', 'Fee & Accounts Management')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'বাংলা ও ইংরেজিতে কথায় রসিদ, বকেয়া হিসাব, দৈনিক ও মাসিক রিপোর্ট।', 'Dual Bangla/English amount-in-words receipts, due tracking & daily/monthly reports.')}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {(['collect', 'receipts', 'reports', 'categories'] as const).map(t => (
            <button
              key={t}
              type="button"
              onClick={() => setActiveTab(t)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg border ${
                activeTab === t
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-200'
              }`}
            >
              {t === 'collect'
                ? tr(lang, 'ফি আদায়', 'Collect Fee')
                : t === 'receipts'
                ? tr(lang, `রসিদসমূহ (${feePayments.length})`, `Receipts (${feePayments.length})`)
                : t === 'reports'
                ? tr(lang, 'আর্থিক রিপোর্ট', 'Reports & Dues')
                : tr(lang, 'ফি খাত সেটআপ', 'Fee Categories')}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'collect' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCollectFee}
            className="lg:col-span-6 bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-4 print:hidden"
          >
            <h3 className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-2">
              <Receipt className="w-4 h-4 text-emerald-700" />
              {tr(lang, 'নতুন ফি আদায় ফরম', 'Fee Collection Form')}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                  {tr(lang, 'শিক্ষার্থী খুঁজুন ও নির্বাচন করুন', 'Search & Select Student')}
                </label>
                <input
                  value={studentSearch}
                  onChange={e => setStudentSearch(e.target.value)}
                  placeholder={tr(lang, 'নাম, রোল বা ভর্তি নং...', 'Name, Roll or Admission No...')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 mb-2"
                />
                <select
                  value={activeStudent?.id || ''}
                  onChange={e => setSelectedStudentId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {filteredStudents.map(st => (
                    <option key={st.id} value={st.id}>
                      {st.nameEn} ({st.nameBn}) · {st.className} ({st.sectionName}) · Roll {st.rollNumber}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'তারিখ', 'Payment Date')}</label>
                <input
                  type="date"
                  value={paymentDate}
                  onChange={e => setPaymentDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'মাস / সেশন', 'Month / Term')}</label>
                <input
                  type="month"
                  value={monthLabel}
                  onChange={e => setMonthLabel(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-500 mb-2">
                {tr(lang, 'ফি খাত নির্বাচন করুন', 'Select Fee Items')}
              </label>
              <div className="space-y-2 max-h-52 overflow-y-auto">
                {feeCategories.map(cat => {
                  const checked = (selectedCatAmounts[cat.id] ?? 0) > 0;
                  return (
                    <div
                      key={cat.id}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-stone-200 dark:border-slate-800"
                    >
                      <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCategory(cat)}
                          className="rounded text-emerald-700"
                        />
                        {lang === 'bn' ? cat.nameBn : cat.name}
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={selectedCatAmounts[cat.id] ?? cat.defaultAmount}
                        onChange={e =>
                          setSelectedCatAmounts(prev => ({
                            ...prev,
                            [cat.id]: Math.max(0, Number(e.target.value)),
                          }))
                        }
                        className="w-24 px-2 py-1 text-xs text-right font-mono tabular-nums rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-stone-500 mb-1">{tr(lang, 'ছাড় (Discount)', 'Discount')}</label>
                <input
                  type="number"
                  min={0}
                  value={discount}
                  onChange={e => setDiscount(Math.max(0, Number(e.target.value)))}
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-stone-500 mb-1">{tr(lang, 'বৃত্তি বাদ', 'Scholarship')}</label>
                <input
                  type="number"
                  min={0}
                  value={scholarshipDeduction}
                  onChange={e => setScholarshipDeduction(Math.max(0, Number(e.target.value)))}
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-stone-500 mb-1">{tr(lang, 'জমা (Paid)', 'Paid Amount')}</label>
                <input
                  type="number"
                  min={0}
                  value={paidNow}
                  placeholder={String(totalPayable)}
                  onChange={e => setPaidNow(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block text-stone-500 mb-1">{tr(lang, 'মাধ্যম', 'Method')}</label>
                <select
                  value={paymentMethod}
                  onChange={e => setPaymentMethod(e.target.value as FeePaymentRecord['paymentMethod'])}
                  className="w-full px-2 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="Cash">{tr(lang, 'নগদ (Cash)', 'Cash')}</option>
                  <option value="bKash">{tr(lang, 'বিকাশ (bKash)', 'bKash')}</option>
                  <option value="Nagad">{tr(lang, 'নগদ মোবাইল (Nagad)', 'Nagad')}</option>
                  <option value="Rocket">{tr(lang, 'রকেট (Rocket)', 'Rocket')}</option>
                  <option value="Bank">{tr(lang, 'ব্যাংক (Bank)', 'Bank')}</option>
                  <option value="Mobile Banking">{tr(lang, 'মোবাইল ব্যাংকিং (অন্যান্য)', 'Mobile Banking (Other)')}</option>
                </select>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-stone-50 dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs space-y-1">
              <div className="flex justify-between">
                <span>{tr(lang, 'প্রদেয় মোট:', 'Total Payable:')}</span>
                <strong className="font-mono tabular-nums">৳ {totalPayable}</strong>
              </div>
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                <span>{tr(lang, 'পরিশোধিত:', 'Paid Now:')}</span>
                <strong className="font-mono tabular-nums">৳ {actualPaid}</strong>
              </div>
              {dueAmount > 0 && (
                <div className="flex justify-between text-rose-600">
                  <span>{tr(lang, 'বকেয়া:', 'Due Remaining:')}</span>
                  <strong className="font-mono tabular-nums">৳ {dueAmount}</strong>
                </div>
              )}
              <div className="pt-1 border-t border-stone-200 dark:border-slate-800 text-[11px] text-stone-600 dark:text-slate-300">
                <div>{numberToBanglaWords(actualPaid)}</div>
                <div>{numberToEnglishWords(actualPaid)}</div>
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-2.5 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              {tr(lang, 'ফি গ্রহণ ও রসিদ তৈরি করুন', 'Collect Fee & Generate Receipt')}
            </button>
          </form>

          {/* Dual Copy Printable Receipt Preview */}
          <div className="lg:col-span-6 space-y-3">
            {previewReceipt ? (
              <>
                <div className="flex items-center justify-end gap-2 print:hidden">
                  <button
                    type="button"
                    onClick={async () => {
                      if (receiptRef.current) {
                        await exportElementsToPdf([receiptRef.current], previewReceipt.receiptNo);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 text-white flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" /> {tr(lang, 'রসিদ প্রিন্ট', 'Print Receipt')}
                  </button>
                </div>
                <div ref={receiptRef} className="space-y-4 bg-white p-4 rounded-xl border border-stone-200">
                  {renderReceiptCopy(previewReceipt, tr(lang, 'অফিস কপি (Original)', 'OFFICE COPY (Original)'))}
                  <div className="border-t-2 border-dashed border-stone-300" />
                  {renderReceiptCopy(previewReceipt, tr(lang, 'শিক্ষার্থী কপি (Duplicate)', 'STUDENT COPY (Duplicate)'))}
                </div>
              </>
            ) : (
              <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-stone-400">
                {tr(lang, 'ফি আদায় করলে এখানে মূল ও ডুপ্লিকেট রসিদ প্রদর্শিত হবে।', 'Submit a fee payment to preview Original & Duplicate receipts here.')}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'receipts' && (
        <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-stone-200 dark:border-slate-800 text-left text-xs uppercase text-stone-500">
                <th className="py-2.5 px-4">{tr(lang, 'রসিদ নং', 'Receipt No')}</th>
                <th className="py-2.5 px-4">{tr(lang, 'তারিখ', 'Date')}</th>
                <th className="py-2.5 px-4">{tr(lang, 'শিক্ষার্থী', 'Student')}</th>
                <th className="py-2.5 px-4">{tr(lang, 'শ্রেণি', 'Class')}</th>
                <th className="py-2.5 px-4 text-right">{tr(lang, 'পরিশোধিত', 'Paid')}</th>
                <th className="py-2.5 px-4 text-right">{tr(lang, 'বকেয়া', 'Due')}</th>
                <th className="py-2.5 px-4 text-right">{tr(lang, 'অ্যাকশন', 'Action')}</th>
              </tr>
            </thead>
            <tbody>
              {feePayments.map(p => (
                <tr key={p.id} className="border-b border-stone-100 dark:border-slate-800/70">
                  <td className="py-2.5 px-4 font-mono font-semibold">{p.receiptNo}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums">{p.paymentDate}</td>
                  <td className="py-2.5 px-4 font-medium">{p.studentName}</td>
                  <td className="py-2.5 px-4">{p.className} ({p.sectionName})</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    ৳ {p.totalPaid}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-600">
                    {p.dueAmount > 0 ? `৳ ${p.dueAmount}` : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewReceipt(p);
                        setActiveTab('collect');
                      }}
                      className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      {tr(lang, 'রসিদ দেখুন', 'View Receipt')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'reports' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-stone-500">{tr(lang, 'দৈনিক আদায়', 'Daily Collection')}</span>
                <input
                  type="date"
                  value={reportFilterDate}
                  onChange={e => setReportFilterDate(e.target.value)}
                  className="text-xs px-2 py-1 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums text-stone-900 dark:text-white">
                ৳ {formatNum(dailyPayments.reduce((s, p) => s + p.totalPaid, 0), lang)}
              </div>
              <div className="text-xs text-stone-500 mt-1">{dailyPayments.length} {tr(lang, 'টি রসিদ', 'receipts')}</div>
            </div>

            <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-stone-500">{tr(lang, 'মাসিক আদায়', 'Monthly Collection')}</span>
                <input
                  type="month"
                  value={reportFilterMonth}
                  onChange={e => setReportFilterMonth(e.target.value)}
                  className="text-xs px-2 py-1 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                ৳ {formatNum(monthlyPayments.reduce((s, p) => s + p.totalPaid, 0), lang)}
              </div>
              <div className="text-xs text-stone-500 mt-1">{monthlyPayments.length} {tr(lang, 'টি রসিদ', 'receipts')}</div>
            </div>

            <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5">
              <div className="text-xs text-stone-500 mb-2">{tr(lang, 'মোট বকেয়া (Outstanding Due)', 'Total Outstanding Due')}</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-rose-600">
                ৳ {formatNum(duePayments.reduce((s, p) => s + p.dueAmount, 0), lang)}
              </div>
              <div className="text-xs text-stone-500 mt-1">{duePayments.length} {tr(lang, 'জন বকেয়া শিক্ষার্থী', 'due records')}</div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                exportRowsToExcel(
                  `Fee_Report_${reportFilterMonth}`,
                  'Monthly Fees',
                  ['Receipt No', 'Date', 'Student', 'Class', 'Paid', 'Due', 'Method'],
                  monthlyPayments.map(p => [p.receiptNo, p.paymentDate, p.studentName, p.className, p.totalPaid, p.dueAmount, p.paymentMethod])
                )
              }
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> {tr(lang, 'মাসিক Excel', 'Monthly Excel')}
            </button>
            <button
              type="button"
              onClick={() =>
                exportRowsToPdf({
                  fileName: `Outstanding_Due_Report_${academicYear}`,
                  title: `${profile.nameEn} - Outstanding Due Fee Report`,
                  headers: ['Receipt', 'Date', 'Student', 'Class', 'Payable', 'Paid', 'Due'],
                  rows: duePayments.map(p => [p.receiptNo, p.paymentDate, p.studentName, p.className, p.totalPayable, p.totalPaid, p.dueAmount]),
                })
              }
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> {tr(lang, 'বকেয়া PDF রিপোর্ট', 'Outstanding Due PDF')}
            </button>
          </div>
        </div>
      )}

      {activeTab === 'categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleAddCategory}
            className="lg:col-span-5 bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
          >
            <h3 className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-emerald-700" />
              {tr(lang, 'নতুন ফি খাত যুক্ত করুন', 'Add Fee Category')}
            </h3>
            <input
              required
              value={newCatForm.name}
              onChange={e => setNewCatForm(f => ({ ...f, name: e.target.value }))}
              placeholder="Category Name (English)"
              className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <input
              value={newCatForm.nameBn}
              onChange={e => setNewCatForm(f => ({ ...f, nameBn: e.target.value }))}
              placeholder="ফি খাতের নাম (বাংলা)"
              className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={newCatForm.type}
                onChange={e => setNewCatForm(f => ({ ...f, type: e.target.value as FeeCategoryRecord['type'] }))}
                className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="Admission">Admission</option>
                <option value="Monthly">Monthly</option>
                <option value="Exam">Exam</option>
                <option value="Session">Session</option>
                <option value="Development">Development</option>
                <option value="Custom">Custom</option>
              </select>
              <input
                type="number"
                min={0}
                value={newCatForm.defaultAmount}
                onChange={e => setNewCatForm(f => ({ ...f, defaultAmount: Number(e.target.value) }))}
                className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> {tr(lang, 'যোগ করুন', 'Add Category')}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
            {feeCategories.map(c => (
              <div
                key={c.id}
                className="flex items-center justify-between p-3 rounded-lg border border-stone-200 dark:border-slate-800 text-sm"
              >
                <div>
                  <div className="font-semibold text-stone-900 dark:text-white">
                    {c.nameBn} · {c.name}
                  </div>
                  <div className="text-xs text-stone-500">{c.type}</div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono font-bold tabular-nums">৳ {c.defaultAmount}</span>
                  <button
                    type="button"
                    onClick={() => handleDeleteCategory(c.id)}
                    className="text-rose-600 p-1 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
