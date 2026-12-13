import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  Image as ImageIcon,
  Lock,
  Plus,
  Save,
  Shield,
  Trash2,
  Upload,
  UserCheck,
  Volume2,
} from 'lucide-react';
import { DEFAULT_QR_ATTENDANCE_SETTINGS, erpDb } from '../../db/erpDatabase';
import { tr } from '../i18n';
import { generateSaltHex, hashPasswordPbkdf2, recordErpAudit, sanitizeUserForDisplay } from '../security';
import { fetchAndSyncQrSettings, saveQrAttendanceSettings } from '../services/qrAttendanceClient';
import {
  ErpAuditLog,
  ErpGlobalSettings,
  ErpLanguage,
  ErpUserAccount,
  ErpUserRole,
  ImageTransform,
  QrAttendanceSettings,
  SchoolProfile,
} from '../types';

interface SchoolSettingsModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  settings: ErpGlobalSettings;
  users: ErpUserAccount[];
  auditLogs: ErpAuditLog[];
  currentUser: { username: string; role: ErpUserRole };
  onSaved: () => void;
  onNotice: (msg: string) => void;
}

const DEFAULT_TRANSFORM: ImageTransform = {
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  opacity: 1,
  borderRadius: 0,
};

export const SchoolSettingsModule: React.FC<SchoolSettingsModuleProps> = ({
  lang,
  profile,
  settings,
  users,
  auditLogs,
  currentUser,
  onSaved,
  onNotice,
}) => {
  const [form, setForm] = useState<SchoolProfile>({ ...profile });
  const [globalSet, setGlobalSet] = useState<ErpGlobalSettings>({ ...settings });
  const [attendanceCfg, setAttendanceCfg] = useState<QrAttendanceSettings>(DEFAULT_QR_ATTENDANCE_SETTINGS);
  const [activeSubTab, setActiveSubTab] = useState<'school' | 'branding' | 'global' | 'security'>('school');
  const [activeAssetKey, setActiveAssetKey] = useState<'logo' | 'signature' | 'seal' | 'watermark'>('logo');

  useEffect(() => {
    let active = true;
    void fetchAndSyncQrSettings().then(cfg => {
      if (active) setAttendanceCfg(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  // Security / User creation state
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<ErpUserRole>('teacher');
  const [newPassword, setNewPassword] = useState('');

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated: SchoolProfile = { ...form, id: 'primary', updatedAt: new Date().toISOString() };
    await erpDb.schoolProfile.put(updated);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'SchoolSettings',
      summary: `Updated school profile (${updated.nameEn})`,
    });
    onSaved();
    onNotice(tr(lang, 'বিদ্যালয়ের তথ্য সংরক্ষিত হয়েছে।', 'School profile saved.'));
  };

  const handleSaveGlobal = async (e: React.FormEvent) => {
    e.preventDefault();
    await erpDb.erpSettings.put({ ...globalSet, id: 'primary' });
    await saveQrAttendanceSettings(attendanceCfg, currentUser).catch(() => {});
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'GlobalSettings',
      summary: `Updated global settings (Year: ${globalSet.academicYear}, Min Attendance: ${globalSet.minScholarshipAttendance}%, Scan Chime: ${attendanceCfg.scanAudioChimeEnabled !== false ? 'On' : 'Off'})`,
    });
    onSaved();
    onNotice(tr(lang, 'গ্লোবাল সেটিংস সংরক্ষিত হয়েছে।', 'Global settings saved.'));
  };

  const handleAssetUpload = async (file: File, key: 'logo' | 'signature' | 'seal' | 'watermark') => {
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type) && !/\.(png|jpe?g|webp|pdf)$/i.test(file.name)) {
      onNotice(tr(lang, 'শুধুমাত্র JPG, PNG, WebP বা PDF ফাইল আপলোড করুন।', 'Please upload JPG, PNG, WebP, or PDF only.'));
      return;
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });

    setForm(prev => {
      const next = { ...prev };
      if (key === 'logo') next.logoDataUrl = dataUrl;
      if (key === 'signature') next.signatureDataUrl = dataUrl;
      if (key === 'seal') next.sealDataUrl = dataUrl;
      if (key === 'watermark') next.watermarkDataUrl = dataUrl;
      return next;
    });
  };

  const currentDataUrl =
    activeAssetKey === 'logo'
      ? form.logoDataUrl
      : activeAssetKey === 'signature'
      ? form.signatureDataUrl
      : activeAssetKey === 'seal'
      ? form.sealDataUrl
      : form.watermarkDataUrl;

  const currentTransform: ImageTransform =
    (activeAssetKey === 'logo'
      ? form.logoTransform
      : activeAssetKey === 'signature'
      ? form.signatureTransform
      : activeAssetKey === 'seal'
      ? form.sealTransform
      : form.watermarkTransform) || { ...DEFAULT_TRANSFORM, opacity: activeAssetKey === 'watermark' ? 0.12 : 1 };

  const updateCurrentTransform = (patch: Partial<ImageTransform>) => {
    const updated = { ...currentTransform, ...patch };
    setForm(prev => ({
      ...prev,
      ...(activeAssetKey === 'logo' ? { logoTransform: updated } : {}),
      ...(activeAssetKey === 'signature' ? { signatureTransform: updated } : {}),
      ...(activeAssetKey === 'seal' ? { sealTransform: updated } : {}),
      ...(activeAssetKey === 'watermark' ? { watermarkTransform: updated } : {}),
    }));
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const uname = newUsername.trim().toLowerCase();
    if (!uname || newPassword.length < 4) {
      onNotice(tr(lang, 'ইউজারনেম এবং কমপক্ষে ৪ অক্ষরের পাসওয়ার্ড দিন।', 'Enter username and at least 4-character password.'));
      return;
    }
    if (users.some(u => u.username.toLowerCase() === uname)) {
      onNotice(tr(lang, 'এই ইউজারনেমটি ইতোমধ্যেই রয়েছে।', 'Username already exists.'));
      return;
    }
    const salt = generateSaltHex();
    const passwordHash = await hashPasswordPbkdf2(newPassword, salt);
    const user: ErpUserAccount = {
      id: `usr-${Date.now()}`,
      username: uname,
      fullName: newFullName.trim() || uname,
      role: newRole,
      passwordHash,
      salt,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    await erpDb.erpUsers.put(user);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'create',
      module: 'Security',
      targetId: user.id,
      summary: `Created ${user.role} user account (${user.username})`,
    });
    setNewUsername('');
    setNewFullName('');
    setNewPassword('');
    onSaved();
    onNotice(tr(lang, 'নতুন ইউজার অ্যাকাউন্ট তৈরি হয়েছে (PBKDF2 এনক্রিপ্টেড)।', 'User account created with salted PBKDF2 hash.'));
  };

  const handleToggleUserActive = async (u: ErpUserAccount) => {
    await erpDb.erpUsers.update(u.id, { isActive: !u.isActive });
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'Security',
      targetId: u.id,
      summary: `${u.isActive ? 'Disabled' : 'Enabled'} user ${u.username}`,
    });
    onSaved();
  };

  const handleDeleteUser = async (u: ErpUserAccount) => {
    await erpDb.erpUsers.delete(u.id);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'delete',
      module: 'Security',
      targetId: u.id,
      summary: `Deleted user ${u.username}`,
    });
    onSaved();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Building2 className="w-5 h-5 text-[#145343] dark:text-emerald-400" />
            <span>{tr(lang, 'প্রতিষ্ঠানের তথ্য, ব্র্যান্ডিং ও নিরাপত্তা সেটিংস', 'Institution Info, Branding & Global Settings')}</span>
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(
              lang,
              'একবার সেটআপ করলে সকল রেজাল্ট কার্ড, প্রবেশপত্র, আইডি কার্ড, ফি রশিদ ও সনদপত্রে স্বয়ংক্রিয়ভাবে ব্যবহৃত হবে।',
              'Configure once and reuse automatically across Result Cards, Admit Cards, ID Cards, Receipts, and Certificates.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 overflow-x-auto">
          {([
            ['school', tr(lang, 'প্রতিষ্ঠানের তথ্য', 'School Info')],
            ['branding', tr(lang, 'লোগো ও স্বাক্ষর', 'Logo & Seal Cropper')],
            ['global', tr(lang, 'গ্লোবাল নিয়ম', 'Global Rules')],
            ['security', tr(lang, 'অ্যাকাউন্ট ও অডিট', 'Security & Logs')],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveSubTab(key)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                activeSubTab === key
                  ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs'
                  : 'text-stone-600 dark:text-slate-300 hover:text-stone-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {activeSubTab === 'school' && (
        <form onSubmit={handleSaveProfile} className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'বিদ্যালয়ের নাম (বাংলা) *', 'School Name (Bangla) *')}
              </label>
              <input
                type="text"
                required
                value={form.nameBn}
                onChange={e => setForm({ ...form, nameBn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'বিদ্যালয়ের নাম (ইংরেজি) *', 'School Name (English) *')}
              </label>
              <input
                type="text"
                required
                value={form.nameEn}
                onChange={e => setForm({ ...form, nameEn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'ঠিকানা (বাংলা)', 'Address (Bangla)')}
              </label>
              <input
                type="text"
                value={form.addressBn}
                onChange={e => setForm({ ...form, addressBn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'ঠিকানা (ইংরেজি)', 'Address (English)')}
              </label>
              <input
                type="text"
                value={form.addressEn}
                onChange={e => setForm({ ...form, addressEn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'EIIN নম্বর (ঐচ্ছিক)', 'EIIN Number (Optional)')}
              </label>
              <input
                type="text"
                value={form.eiin}
                onChange={e => setForm({ ...form, eiin: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'স্কুল কোড', 'School Code')}
              </label>
              <input
                type="text"
                value={form.schoolCode}
                onChange={e => setForm({ ...form, schoolCode: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'মোবাইল / যোগাযোগ', 'Contact Phone')}
              </label>
              <input
                type="text"
                value={form.phone}
                onChange={e => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'ওয়েবসাইট', 'Website')}
              </label>
              <input
                type="text"
                value={form.website}
                onChange={e => setForm({ ...form, website: e.target.value })}
                placeholder="https://..."
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'অধ্যক্ষ / প্রধান শিক্ষকের নাম (বাংলা)', "Principal's Name (Bangla)")}
              </label>
              <input
                type="text"
                value={form.principalNameBn}
                onChange={e => setForm({ ...form, principalNameBn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'অধ্যক্ষ / প্রধান শিক্ষকের নাম (ইংরেজি)', "Principal's Name (English)")}
              </label>
              <input
                type="text"
                value={form.principalNameEn}
                onChange={e => setForm({ ...form, principalNameEn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'প্রতিষ্ঠার সাল', 'Established Year')}
              </label>
              <input
                type="text"
                value={form.establishedYear}
                onChange={e => setForm({ ...form, establishedYear: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'ইমেইল', 'Email')}
              </label>
              <input
                type="email"
                value={form.email}
                onChange={e => setForm({ ...form, email: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'শিক্ষা বোর্ড', 'Education Board')}
              </label>
              <select
                value={form.educationBoard || 'Dhaka'}
                onChange={e => setForm({ ...form, educationBoard: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              >
                <option value="Dhaka">{tr(lang, 'ঢাকা শিক্ষা বোর্ড (Dhaka)', 'Dhaka Board')}</option>
                <option value="Cumilla">{tr(lang, 'কুমিল্লা বোর্ড (Cumilla)', 'Cumilla Board')}</option>
                <option value="Rajshahi">{tr(lang, 'রাজশাহী বোর্ড (Rajshahi)', 'Rajshahi Board')}</option>
                <option value="Chattogram">{tr(lang, 'চট্টগ্রাম বোর্ড (Chattogram)', 'Chattogram Board')}</option>
                <option value="Sylhet">{tr(lang, 'সিলেট বোর্ড (Sylhet)', 'Sylhet Board')}</option>
                <option value="Barishal">{tr(lang, 'বরিশাল বোর্ড (Barishal)', 'Barishal Board')}</option>
                <option value="Jashore">{tr(lang, 'যশোর বোর্ড (Jashore)', 'Jashore Board')}</option>
                <option value="Dinajpur">{tr(lang, 'দিনাজপুর বোর্ড (Dinajpur)', 'Dinajpur Board')}</option>
                <option value="Mymensingh">{tr(lang, 'ময়মনসিংহ বোর্ড (Mymensingh)', 'Mymensingh Board')}</option>
                <option value="Madrasah">{tr(lang, 'বাংলাদেশ মাদ্রাসা শিক্ষা বোর্ড', 'Madrasah Education Board')}</option>
                <option value="Technical">{tr(lang, 'বাংলাদেশ কারিগরি শিক্ষা বোর্ড', 'Technical Education Board')}</option>
                <option value="Other">{tr(lang, 'অন্যান্য / ইংলিশ মিডিয়াম', 'Other / English Medium')}</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'মাধ্যম / ভার্সন', 'Medium / Version')}
              </label>
              <select
                value={form.mediumVersion || 'Both'}
                onChange={e => setForm({ ...form, mediumVersion: e.target.value as SchoolProfile['mediumVersion'] })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              >
                <option value="Bangla">{tr(lang, 'বাংলা মাধ্যম (Bangla Medium)', 'Bangla Medium')}</option>
                <option value="English Version">{tr(lang, 'ইংলিশ ভার্সন (English Version)', 'English Version')}</option>
                <option value="Both">{tr(lang, 'বাংলা ও ইংলিশ ভার্সন উভয়', 'Bangla & English Version')}</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'শিফট ব্যবস্থা', 'Shift System')}
              </label>
              <select
                value={form.shiftMode || 'Morning & Day Shift'}
                onChange={e => setForm({ ...form, shiftMode: e.target.value as SchoolProfile['shiftMode'] })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              >
                <option value="Single Shift">{tr(lang, 'একক শিফট (Single Shift)', 'Single Shift')}</option>
                <option value="Morning & Day Shift">{tr(lang, 'প্রভাতী ও দিবা শিফট (Morning & Day)', 'Morning & Day Shift')}</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'এমপিও কোড (ঐচ্ছিক)', 'MPO Code (Optional)')}
              </label>
              <input
                type="text"
                value={form.mpoCode || ''}
                onChange={e => setForm({ ...form, mpoCode: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white font-mono"
              />
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold flex items-center gap-2"
            >
              <Save className="w-4 h-4" />
              <span>{tr(lang, 'প্রতিষ্ঠানের তথ্য সংরক্ষণ করুন', 'Save School Profile')}</span>
            </button>
          </div>
        </form>
      )}

      {activeSubTab === 'branding' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 space-y-5">
          <div className="flex flex-wrap gap-2">
            {([
              ['logo', tr(lang, 'স্কুল লোগো', 'School Logo')],
              ['signature', tr(lang, 'অধ্যক্ষের স্বাক্ষর', 'Principal Signature')],
              ['seal', tr(lang, 'স্কুল সিল', 'School Seal')],
              ['watermark', tr(lang, 'জলছাপ (ওয়াটারমার্ক)', 'Watermark')],
            ] as const).map(([key, lbl]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveAssetKey(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  activeAssetKey === key
                    ? 'bg-[#145343] text-white border-[#145343]'
                    : 'bg-stone-50 dark:bg-slate-800 text-stone-700 dark:text-slate-300 border-stone-200 dark:border-slate-700'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
            <div className="space-y-3">
              <label className="block border-2 border-dashed border-stone-300 dark:border-slate-700 rounded-xl p-6 text-center cursor-pointer hover:border-[#145343] transition-colors">
                <Upload className="w-6 h-6 mx-auto text-[#145343] dark:text-emerald-400 mb-2" />
                <div className="text-xs font-semibold text-stone-800 dark:text-slate-200">
                  {tr(lang, 'ফাইল আপলোড করুন (JPG, PNG, WebP, PDF)', 'Upload Image or PDF (JPG, PNG, WebP, PDF)')}
                </div>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.pdf,image/*,application/pdf"
                  className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0];
                    if (f) void handleAssetUpload(f, activeAssetKey);
                  }}
                />
              </label>

              {/* Crop / Resize / Position Controls */}
              <div className="space-y-3 p-4 rounded-xl bg-stone-50 dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs">
                <div className="font-bold text-stone-800 dark:text-slate-200">
                  {tr(lang, 'ক্রপ, রিসাইজ ও পজিশন কন্ট্রোল', 'Crop, Resize & Position Controls')}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-stone-600 dark:text-slate-400">
                      {tr(lang, 'জুম / সাইজ', 'Scale / Zoom')} ({currentTransform.scale.toFixed(2)}x)
                    </span>
                    <input
                      type="range"
                      min={0.4}
                      max={2.2}
                      step={0.05}
                      value={currentTransform.scale}
                      onChange={e => updateCurrentTransform({ scale: Number(e.target.value) })}
                      className="w-full mt-1"
                    />
                  </label>
                  <label className="block">
                    <span className="text-stone-600 dark:text-slate-400">
                      {tr(lang, 'স্বচ্ছতা (Opacity)', 'Opacity')} ({Math.round(currentTransform.opacity * 100)}%)
                    </span>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.05}
                      value={currentTransform.opacity}
                      onChange={e => updateCurrentTransform({ opacity: Number(e.target.value) })}
                      className="w-full mt-1"
                    />
                  </label>
                  <label className="block">
                    <span className="text-stone-600 dark:text-slate-400">
                      {tr(lang, 'অনুভূমিক পজিশন X', 'Offset X')} ({currentTransform.offsetX}px)
                    </span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      value={currentTransform.offsetX}
                      onChange={e => updateCurrentTransform({ offsetX: Number(e.target.value) })}
                      className="w-full mt-1"
                    />
                  </label>
                  <label className="block">
                    <span className="text-stone-600 dark:text-slate-400">
                      {tr(lang, 'উল্লম্ব পজিশন Y', 'Offset Y')} ({currentTransform.offsetY}px)
                    </span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      value={currentTransform.offsetY}
                      onChange={e => updateCurrentTransform({ offsetY: Number(e.target.value) })}
                      className="w-full mt-1"
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Live Preview Box */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                {tr(lang, 'লাইভ প্রিভিউ (ক্রপড ফ্রেম)', 'Live Cropped Preview')}
              </div>
              <div className="h-56 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-900 flex items-center justify-center overflow-hidden relative">
                {currentDataUrl ? (
                  currentDataUrl.startsWith('data:application/pdf') ? (
                    <div className="text-xs text-stone-600 dark:text-slate-300 text-center p-4">
                      <Check className="w-6 h-6 text-emerald-600 mx-auto mb-1" />
                      {tr(lang, 'PDF অ্যাসেট যুক্ত হয়েছে', 'PDF asset attached')}
                    </div>
                  ) : (
                    <img
                      src={currentDataUrl}
                      alt={activeAssetKey}
                      className="max-h-44 object-contain transition-transform"
                      style={{
                        opacity: currentTransform.opacity,
                        transform: `translate(${currentTransform.offsetX}px, ${currentTransform.offsetY}px) scale(${currentTransform.scale})`,
                      }}
                    />
                  )
                ) : (
                  <div className="text-xs text-stone-400 flex flex-col items-center gap-1">
                    <ImageIcon className="w-6 h-6" />
                    <span>{tr(lang, 'কোনো ছবি যুক্ত করা হয়নি', 'No asset uploaded')}</span>
                  </div>
                )}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSaveProfile}
                  className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold flex items-center gap-2"
                >
                  <Save className="w-4 h-4" />
                  <span>{tr(lang, 'লোগো ও স্বাক্ষর সংরক্ষণ করুন', 'Save Branding Assets')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'global' && (
        <form onSubmit={handleSaveGlobal} className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'শিক্ষাবর্ষ (Academic Year)', 'Academic Year')}
              </label>
              <input
                type="text"
                value={globalSet.academicYear}
                onChange={e => setGlobalSet({ ...globalSet, academicYear: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'ডিফল্ট ভাষা', 'Default Language')}
              </label>
              <select
                value={globalSet.language}
                onChange={e => setGlobalSet({ ...globalSet, language: e.target.value as ErpLanguage })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              >
                <option value="bn">বাংলা (Bangla)</option>
                <option value="en">English</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'বৃত্তির জন্য ন্যূনতম উপস্থিতি (%)', 'Min Attendance for Scholarship (%)')}
              </label>
              <input
                type="number"
                min={0}
                max={100}
                value={globalSet.minScholarshipAttendance}
                onChange={e => setGlobalSet({ ...globalSet, minScholarshipAttendance: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'অটো ব্যাকআপ রিমাইন্ডার (দিন)', 'Backup Reminder Interval (Days)')}
              </label>
              <input
                type="number"
                min={1}
                max={90}
                value={globalSet.backupReminderDays}
                onChange={e => setGlobalSet({ ...globalSet, backupReminderDays: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'ডিফল্ট পেজ সাইজ', 'Default Print Page Size')}
              </label>
              <select
                value={globalSet.defaultPageSize}
                onChange={e => setGlobalSet({ ...globalSet, defaultPageSize: e.target.value as 'A4' | 'Letter' })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              >
                <option value="A4">A4 (210 × 297 mm)</option>
                <option value="Letter">Letter</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                {tr(lang, 'ডকুমেন্ট ফন্ট স্টাইল', 'Document Font Style')}
              </label>
              <select
                value={globalSet.defaultFont}
                onChange={e => setGlobalSet({ ...globalSet, defaultFont: e.target.value as 'academic' | 'sutonny' | 'serif' })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              >
                <option value="academic">Modern Bilingual (Plus Jakarta + SutonnyMJ)</option>
                <option value="sutonny">Classic SutonnyMJ Print</option>
                <option value="serif">Formal Academic Serif</option>
              </select>
            </div>
          </div>

          <div className="pt-3 border-t border-stone-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="flex items-center gap-2.5 cursor-pointer text-xs text-stone-800 dark:text-slate-200 font-semibold">
              <input
                type="checkbox"
                checked={attendanceCfg.scanAudioChimeEnabled !== false}
                onChange={e =>
                  setAttendanceCfg(prev => ({ ...prev, scanAudioChimeEnabled: e.target.checked }))
                }
                className="rounded text-[#145343]"
              />
              <Volume2 className="w-4 h-4 text-[#145343] dark:text-emerald-400 shrink-0" />
              <span>
                {tr(
                  lang,
                  'সফল QR ও OCR স্ক্যানের সময় অডিও কনফার্মেশন শব্দ (Chime) চালু রাখুন',
                  'Play audio confirmation chime on successful QR/OCR scans'
                )}
              </span>
            </label>

            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold flex items-center gap-2 self-end sm:self-auto shrink-0"
            >
              <Save className="w-4 h-4" />
              <span>{tr(lang, 'সেটিংস সংরক্ষণ করুন', 'Save Global Settings')}</span>
            </button>
          </div>
        </form>
      )}

      {activeSubTab === 'security' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 space-y-4">
            <div className="flex items-center gap-2 text-sm font-bold text-stone-900 dark:text-white">
              <Shield className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
              <span>{tr(lang, 'রোল-ভিত্তিক লোকাল ইউজার অ্যাকাউন্ট (PBKDF2 এনক্রিপ্টেড)', 'Role-Based Local Accounts (PBKDF2 Salted Hash)')}</span>
            </div>

            <form onSubmit={handleCreateUser} className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
              <input
                type="text"
                required
                placeholder={tr(lang, 'ইউজারনেম', 'Username')}
                value={newUsername}
                onChange={e => setNewUsername(e.target.value)}
                className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
              <input
                type="text"
                placeholder={tr(lang, 'পূর্ণ নাম', 'Full Name')}
                value={newFullName}
                onChange={e => setNewFullName(e.target.value)}
                className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
              <select
                value={newRole}
                onChange={e => setNewRole(e.target.value as ErpUserRole)}
                className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              >
                <option value="admin">Administrator</option>
                <option value="teacher">Teacher</option>
                <option value="accountant">Accountant</option>
                <option value="exam_controller">Exam Controller</option>
              </select>
              <input
                type="password"
                required
                minLength={4}
                placeholder={tr(lang, 'পাসওয়ার্ড (৪+ অক্ষর)', 'Password (4+ chars)')}
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{tr(lang, 'যুক্ত করুন', 'Add Account')}</span>
              </button>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-stone-200 dark:border-slate-700 text-stone-500 dark:text-slate-400">
                    <th className="py-2 pr-3">Username</th>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                  {users.map(u => {
                    const safe = sanitizeUserForDisplay(u);
                    return (
                      <tr key={safe.id}>
                        <td className="py-2 pr-3 font-mono font-semibold text-stone-900 dark:text-white">{safe.username}</td>
                        <td className="py-2 pr-3 text-stone-700 dark:text-slate-300">{safe.fullName}</td>
                        <td className="py-2 pr-3 uppercase font-semibold text-[#145343] dark:text-emerald-400">{safe.role}</td>
                        <td className="py-2 pr-3">
                          {safe.isActive ? (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1">
                              <UserCheck className="w-3.5 h-3.5" /> Active
                            </span>
                          ) : (
                            <span className="text-rose-600 font-semibold flex items-center gap-1">
                              <Lock className="w-3.5 h-3.5" /> Disabled
                            </span>
                          )}
                        </td>
                        <td className="py-2 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => handleToggleUserActive(u)}
                            className="px-2 py-1 rounded border border-stone-200 dark:border-slate-700 hover:bg-stone-100 dark:hover:bg-slate-800"
                          >
                            {u.isActive ? tr(lang, 'বন্ধ করুন', 'Disable') : tr(lang, 'সচল করুন', 'Enable')}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(u)}
                            className="p-1 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {users.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-4 text-center text-stone-500">
                        {tr(
                          lang,
                          'কোনো পাসওয়ার্ড-সুরক্ষিত অ্যাকাউন্ট তৈরি হয়নি। উপরের ফর্ম থেকে প্রথম এডমিন পাসওয়ার্ড সেট করুন।',
                          'No local password accounts configured yet. Create your first Admin password above to lock unauthorized access.'
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 space-y-3">
            <h3 className="text-sm font-bold text-stone-900 dark:text-white">
              {tr(lang, 'সিস্টেম অ্যাক্টিভিটি ও অডিট লগ', 'System Activity & Audit Logs')}
            </h3>
            <div className="max-h-72 overflow-y-auto divide-y divide-stone-100 dark:divide-slate-800 text-xs">
              {auditLogs.slice(0, 60).map(log => (
                <div key={log.id} className="py-2 flex items-start justify-between gap-4">
                  <div>
                    <span className="font-semibold text-stone-900 dark:text-white">{log.actorUsername}</span>
                    <span className="text-stone-400 mx-1.5">({log.actorRole})</span>
                    <span className="text-stone-700 dark:text-slate-300">{log.summary}</span>
                  </div>
                  <div className="font-mono text-[11px] text-stone-400 whitespace-nowrap tabular-nums">
                    {new Date(log.timestamp).toLocaleString()}
                  </div>
                </div>
              ))}
              {auditLogs.length === 0 && (
                <div className="py-4 text-center text-stone-400">
                  {tr(lang, 'এখনও কোনো অডিট লগ তৈরি হয়নি।', 'No audit logs recorded yet.')}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
