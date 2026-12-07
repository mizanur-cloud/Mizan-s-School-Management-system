import React, { useMemo, useState } from 'react';
import {
  Briefcase,
  Calendar,
  Check,
  DollarSign,
  Edit2,
  Plus,
  Printer,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import {
  ErpLanguage,
  ErpUserRole,
  LeaveRequestRecord,
  SalaryRecord,
  StaffRecord,
} from '../types';
import { TimetableEntry } from '../../types';

interface StaffManagementModuleProps {
  lang: ErpLanguage;
  staff: StaffRecord[];
  leaveRequests: LeaveRequestRecord[];
  salaryRecords: SalaryRecord[];
  routineEntries: TimetableEntry[];
  currentUser: { username: string; role: ErpUserRole };
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const StaffManagementModule: React.FC<StaffManagementModuleProps> = ({
  lang,
  staff,
  leaveRequests,
  salaryRecords,
  routineEntries,
  currentUser,
  onChanged,
  onNotice,
}) => {
  const [tab, setTab] = useState<'directory' | 'leave' | 'salary' | 'workload'>('directory');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Partial<StaffRecord>>({
    employeeId: `EMP-${Date.now().toString().slice(-4)}`,
    name: '',
    nameBn: '',
    designation: 'Assistant Teacher',
    department: 'Academic',
    subject: '',
    mobile: '',
    joiningDate: new Date().toISOString().slice(0, 10),
    address: '',
    qualification: '',
    employmentStatus: 'Active',
    basicSalary: 18000,
  });

  // Leave form
  const [leaveStaffId, setLeaveStaffId] = useState(staff[0]?.id || '');
  const [leaveType, setLeaveType] = useState<'Casual' | 'Medical' | 'Earned' | 'Other'>('Casual');
  const [leaveStart, setLeaveStart] = useState(new Date().toISOString().slice(0, 10));
  const [leaveEnd, setLeaveEnd] = useState(new Date().toISOString().slice(0, 10));
  const [leaveReason, setLeaveReason] = useState('');

  // Salary form
  const [salaryMonth, setSalaryMonth] = useState(new Date().toISOString().slice(0, 7));
  const [salaryStaffId, setSalaryStaffId] = useState(staff[0]?.id || '');
  const [allowances, setAllowances] = useState(0);
  const [deductions, setDeductions] = useState(0);

  const workloadRows = useMemo(() => {
    return staff.map(s => {
      const periods = s.linkedTeacherId
        ? routineEntries.filter(e => e.teacherId === s.linkedTeacherId).length
        : 0;
      return { staff: s, weeklyPeriods: periods };
    });
  }, [staff, routineEntries]);

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name?.trim()) return;
    const now = new Date().toISOString();
    const record: StaffRecord = {
      id: editingId || `stf-${Date.now()}`,
      employeeId: (form.employeeId || '').trim() || `EMP-${Date.now().toString().slice(-4)}`,
      name: form.name.trim(),
      nameBn: (form.nameBn || form.name).trim(),
      photoDataUrl: form.photoDataUrl,
      designation: form.designation || 'Assistant Teacher',
      department: form.department || 'Academic',
      subject: form.subject || '',
      mobile: form.mobile || '',
      email: form.email || '',
      joiningDate: form.joiningDate || now.slice(0, 10),
      address: form.address || '',
      qualification: form.qualification || '',
      employmentStatus: form.employmentStatus || 'Active',
      basicSalary: Number(form.basicSalary || 0),
      linkedTeacherId: form.linkedTeacherId,
      createdAt: now,
      updatedAt: now,
    };
    await erpDb.staff.put(record);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: editingId ? 'update' : 'create',
      module: 'Staff',
      targetId: record.id,
      summary: `${editingId ? 'Updated' : 'Added'} staff ${record.name} (${record.employeeId})`,
    });
    setIsFormOpen(false);
    setEditingId(null);
    onChanged();
    onNotice(tr(lang, 'শিক্ষক/স্টাফ তথ্য সংরক্ষিত হয়েছে।', 'Staff record saved.'));
  };

  const handleCreateLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = staff.find(s => s.id === leaveStaffId);
    if (!target) return;
    const start = new Date(leaveStart).getTime();
    const end = new Date(leaveEnd).getTime();
    const days = Math.max(1, Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1);
    const req: LeaveRequestRecord = {
      id: `lv-${Date.now()}`,
      staffId: target.id,
      staffName: target.name,
      leaveType,
      startDate: leaveStart,
      endDate: leaveEnd,
      days,
      reason: leaveReason.trim(),
      status: 'Pending',
      createdAt: new Date().toISOString(),
    };
    await erpDb.leaveRequests.put(req);
    setLeaveReason('');
    onChanged();
    onNotice(tr(lang, 'ছুটির আবেদন সংরক্ষিত হয়েছে।', 'Leave request recorded.'));
  };

  const handleLeaveAction = async (req: LeaveRequestRecord, status: 'Approved' | 'Rejected') => {
    await erpDb.leaveRequests.update(req.id, { status, approvedBy: currentUser.username });
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'approve',
      module: 'StaffLeave',
      targetId: req.id,
      summary: `${status} ${req.leaveType} leave for ${req.staffName} (${req.days} days)`,
    });
    onChanged();
  };

  const handlePaySalary = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = staff.find(s => s.id === salaryStaffId);
    if (!target) return;
    const net = Math.max(0, target.basicSalary + allowances - deductions);
    const rec: SalaryRecord = {
      id: `sal-${Date.now()}`,
      staffId: target.id,
      staffName: target.name,
      employeeId: target.employeeId,
      month: salaryMonth,
      basicSalary: target.basicSalary,
      allowances,
      deductions,
      netSalary: net,
      status: 'Paid',
      paidDate: new Date().toISOString().slice(0, 10),
      receiptNo: `SAL-${Date.now().toString().slice(-6)}`,
      paidBy: currentUser.username,
    };
    await erpDb.salaryRecords.put(rec);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'create',
      module: 'Payroll',
      targetId: rec.id,
      summary: `Paid salary ৳${net} to ${target.name} for ${salaryMonth}`,
    });
    onChanged();
    onNotice(tr(lang, 'বেতন রশিদ তৈরি ও সংরক্ষিত হয়েছে।', 'Salary payment recorded.'));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-[#145343] dark:text-emerald-400" />
            <span>{tr(lang, 'শিক্ষক ও কর্মচারী ব্যবস্থাপনা', 'Teacher & Staff Management')}</span>
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(lang, `মোট: ${formatNum(staff.length, lang)} জন`, `Total Staff: ${staff.length}`)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
            {([
              ['directory', tr(lang, 'তালিকা', 'Directory')],
              ['leave', tr(lang, 'ছুটি ব্যবস্থাপনা', 'Leave')],
              ['salary', tr(lang, 'বেতন রেকর্ড', 'Salary')],
              ['workload', tr(lang, 'ক্লাস লোড', 'Workload')],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap ${
                  tab === k ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs' : 'text-stone-600 dark:text-slate-300'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setForm({
                employeeId: `EMP-${Date.now().toString().slice(-4)}`,
                name: '',
                designation: 'Assistant Teacher',
                department: 'Academic',
                employmentStatus: 'Active',
                basicSalary: 18000,
                joiningDate: new Date().toISOString().slice(0, 10),
              });
              setIsFormOpen(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>{tr(lang, 'নতুন শিক্ষক/স্টাফ', 'Add Staff')}</span>
          </button>
        </div>
      </div>

      {tab === 'directory' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-stone-50 dark:bg-slate-900/70 border-b border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-300">
                <th className="p-3">ID</th>
                <th className="p-3">{tr(lang, 'নাম ও পদবি', 'Name & Designation')}</th>
                <th className="p-3">{tr(lang, 'বিভাগ / বিষয়', 'Dept / Subject')}</th>
                <th className="p-3">{tr(lang, 'মোবাইল', 'Mobile')}</th>
                <th className="p-3 text-right">{tr(lang, 'মূল বেতন', 'Basic Salary')}</th>
                <th className="p-3">{tr(lang, 'অবস্থা', 'Status')}</th>
                <th className="p-3 text-right">{tr(lang, 'কার্যক্রম', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
              {staff.map(s => (
                <tr key={s.id} className="hover:bg-stone-50/70 dark:hover:bg-slate-800/40">
                  <td className="p-3 font-mono font-semibold">{s.employeeId}</td>
                  <td className="p-3">
                    <div className="font-semibold text-stone-900 dark:text-white">{s.name}</div>
                    <div className="text-[11px] text-stone-500">{s.designation} · {s.qualification}</div>
                  </td>
                  <td className="p-3">{s.department}{s.subject ? ` · ${s.subject}` : ''}</td>
                  <td className="p-3 font-mono">{s.mobile || '-'}</td>
                  <td className="p-3 text-right font-mono tabular-nums">৳{formatNum(s.basicSalary.toLocaleString(), lang)}</td>
                  <td className="p-3 font-semibold text-emerald-700 dark:text-emerald-400">{s.employmentStatus}</td>
                  <td className="p-3 text-right space-x-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(s.id);
                        setForm({ ...s });
                        setIsFormOpen(true);
                      }}
                      className="p-1.5 rounded hover:bg-stone-100 text-[#145343] dark:text-emerald-400"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await erpDb.staff.delete(s.id);
                        onChanged();
                      }}
                      className="p-1.5 rounded hover:bg-rose-50 text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'leave' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleCreateLeave} className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3 text-xs">
            <h3 className="text-sm font-bold flex items-center gap-1.5"><Calendar className="w-4 h-4 text-[#145343]" /> {tr(lang, 'ছুটির আবেদন', 'Leave Application')}</h3>
            <select value={leaveStaffId} onChange={e => setLeaveStaffId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
              {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select value={leaveType} onChange={e => setLeaveType(e.target.value as any)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
              <option value="Casual">{tr(lang, 'নৈমিত্তিক ছুটি (Casual)', 'Casual Leave')}</option>
              <option value="Medical">{tr(lang, 'চিকিৎসা ছুটি (Medical)', 'Medical Leave')}</option>
              <option value="Earned">{tr(lang, 'অর্জিত ছুটি (Earned)', 'Earned Leave')}</option>
              <option value="Other">{tr(lang, 'অন্যান্য', 'Other')}</option>
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input type="date" value={leaveStart} onChange={e => setLeaveStart(e.target.value)} className="px-2 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <input type="date" value={leaveEnd} onChange={e => setLeaveEnd(e.target.value)} className="px-2 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
            </div>
            <textarea rows={2} placeholder={tr(lang, 'ছুটির কারণ...', 'Reason...')} value={leaveReason} onChange={e => setLeaveReason(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
            <button type="submit" className="w-full py-2 rounded-lg bg-[#145343] text-white font-bold">{tr(lang, 'জমা দিন', 'Submit Request')}</button>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                  <th className="p-2">{tr(lang, 'শিক্ষক/স্টাফ', 'Staff')}</th>
                  <th className="p-2">{tr(lang, 'ধরন', 'Type')}</th>
                  <th className="p-2">{tr(lang, 'তারিখ ও দিন', 'Dates')}</th>
                  <th className="p-2">{tr(lang, 'অবস্থা', 'Status')}</th>
                  <th className="p-2 text-right">{tr(lang, 'সিদ্ধান্ত', 'Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                {leaveRequests.map(req => (
                  <tr key={req.id}>
                    <td className="p-2 font-semibold">{req.staffName}<div className="text-[11px] font-normal text-stone-500">{req.reason}</div></td>
                    <td className="p-2">{req.leaveType}</td>
                    <td className="p-2 font-mono">{req.startDate} → {req.endDate} ({req.days}d)</td>
                    <td className="p-2 font-semibold">{req.status}</td>
                    <td className="p-2 text-right space-x-1">
                      {req.status === 'Pending' && (
                        <>
                          <button type="button" onClick={() => handleLeaveAction(req, 'Approved')} className="px-2 py-1 rounded bg-emerald-600 text-white"><Check className="w-3 h-3" /></button>
                          <button type="button" onClick={() => handleLeaveAction(req, 'Rejected')} className="px-2 py-1 rounded bg-rose-600 text-white"><X className="w-3 h-3" /></button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {leaveRequests.length === 0 && (
                  <tr><td colSpan={5} className="p-6 text-center text-stone-400">{tr(lang, 'কোনো ছুটির আবেদন নেই।', 'No leave requests.')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'salary' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handlePaySalary} className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3 text-xs">
            <h3 className="text-sm font-bold flex items-center gap-1.5"><DollarSign className="w-4 h-4 text-[#145343]" /> {tr(lang, 'বেতন প্রদান', 'Process Salary')}</h3>
            <select value={salaryStaffId} onChange={e => setSalaryStaffId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
              {staff.map(s => <option key={s.id} value={s.id}>{s.name} (৳{s.basicSalary})</option>)}
            </select>
            <input type="month" value={salaryMonth} onChange={e => setSalaryMonth(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block mb-1">{tr(lang, 'ভাতা (+)', 'Allowance (+)')}</label>
                <input type="number" value={allowances} onChange={e => setAllowances(Number(e.target.value))} className="w-full px-2 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              </div>
              <div>
                <label className="block mb-1">{tr(lang, 'কর্তন (-)', 'Deduction (-)')}</label>
                <input type="number" value={deductions} onChange={e => setDeductions(Number(e.target.value))} className="w-full px-2 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              </div>
            </div>
            <button type="submit" className="w-full py-2 rounded-lg bg-[#145343] text-white font-bold">{tr(lang, 'বেতন প্রদান নিশ্চিত করুন', 'Record Salary Payment')}</button>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 overflow-x-auto">
            <div className="flex justify-between items-center mb-2">
              <span className="text-sm font-bold">{tr(lang, 'বেতন প্রদানের ইতিহাস', 'Salary Payment History')}</span>
              <button type="button" onClick={() => window.print()} className="no-print text-xs px-2.5 py-1 rounded border border-stone-200 flex items-center gap-1"><Printer className="w-3.5 h-3.5" /> Print</button>
            </div>
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                  <th className="p-2">Receipt</th>
                  <th className="p-2">Staff</th>
                  <th className="p-2">Month</th>
                  <th className="p-2 text-right">Basic</th>
                  <th className="p-2 text-right">Net Paid</th>
                  <th className="p-2">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                {salaryRecords.map(r => (
                  <tr key={r.id}>
                    <td className="p-2 font-mono">{r.receiptNo}</td>
                    <td className="p-2 font-semibold">{r.staffName}</td>
                    <td className="p-2 font-mono">{r.month}</td>
                    <td className="p-2 text-right font-mono tabular-nums">৳{r.basicSalary}</td>
                    <td className="p-2 text-right font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">৳{r.netSalary}</td>
                    <td className="p-2 font-mono">{r.paidDate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'workload' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 overflow-x-auto">
          <h3 className="text-sm font-bold mb-3 flex items-center gap-2"><Briefcase className="w-4 h-4 text-[#145343]" /> {tr(lang, 'সাপ্তাহিক পাঠদান ওয়ার্কলোড রিপোর্ট (রুটিন থেকে সংযুক্ত)', 'Weekly Teaching Workload Report (Synced from Routine)')}</h3>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                <th className="p-2">ID</th>
                <th className="p-2">Teacher</th>
                <th className="p-2">Designation</th>
                <th className="p-2 text-right">Weekly Scheduled Periods</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
              {workloadRows.map(w => (
                <tr key={w.staff.id}>
                  <td className="p-2 font-mono">{w.staff.employeeId}</td>
                  <td className="p-2 font-semibold">{w.staff.name}</td>
                  <td className="p-2">{w.staff.designation}</td>
                  <td className="p-2 text-right font-mono tabular-nums font-bold">{formatNum(w.weeklyPeriods, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add/Edit Staff Modal */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveStaff} className="bg-white dark:bg-[#141a20] rounded-2xl border border-stone-200 dark:border-slate-800 w-full max-w-2xl p-6 space-y-4 text-xs">
            <div className="flex justify-between items-center border-b border-stone-200 dark:border-slate-800 pb-2">
              <h3 className="text-base font-bold">{editingId ? tr(lang, 'স্টাফ তথ্য সম্পাদনা', 'Edit Staff') : tr(lang, 'নতুন শিক্ষক/স্টাফ যুক্ত করুন', 'Add Teacher / Staff')}</h3>
              <button type="button" onClick={() => setIsFormOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input type="text" required placeholder="Employee ID" value={form.employeeId || ''} onChange={e => setForm({ ...form, employeeId: e.target.value })} className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              <input type="text" required placeholder="Full Name *" value={form.name || ''} onChange={e => setForm({ ...form, name: e.target.value })} className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <input type="text" placeholder="Name (Bangla)" value={form.nameBn || ''} onChange={e => setForm({ ...form, nameBn: e.target.value })} className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <input type="text" placeholder="Designation" value={form.designation || ''} onChange={e => setForm({ ...form, designation: e.target.value })} className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <input type="text" placeholder="Department" value={form.department || ''} onChange={e => setForm({ ...form, department: e.target.value })} className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <input type="text" placeholder="Subject" value={form.subject || ''} onChange={e => setForm({ ...form, subject: e.target.value })} className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <input type="text" placeholder="Mobile" value={form.mobile || ''} onChange={e => setForm({ ...form, mobile: e.target.value })} className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              <input type="date" value={form.joiningDate || ''} onChange={e => setForm({ ...form, joiningDate: e.target.value })} className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <input type="text" placeholder="Educational Qualification" value={form.qualification || ''} onChange={e => setForm({ ...form, qualification: e.target.value })} className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <input type="number" placeholder="Basic Salary" value={form.basicSalary || 0} onChange={e => setForm({ ...form, basicSalary: Number(e.target.value) })} className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              <input type="text" placeholder="Address" value={form.address || ''} onChange={e => setForm({ ...form, address: e.target.value })} className="sm:col-span-2 px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">{tr(lang, 'ছবি আপলোড', 'Upload Photo')}</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={e => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const reader = new FileReader();
                    reader.onload = () => setForm(prev => ({ ...prev, photoDataUrl: String(reader.result || '') }));
                    reader.readAsDataURL(f);
                  }}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setIsFormOpen(false)} className="px-4 py-2 rounded-lg border border-stone-200">{tr(lang, 'বাতিল', 'Cancel')}</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#145343] text-white font-bold">{tr(lang, 'সংরক্ষণ করুন', 'Save Staff')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
