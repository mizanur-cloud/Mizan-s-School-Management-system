import React, { useState } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { tr } from '../i18n';
import {
  generateSaltHex,
  hashPasswordPbkdf2,
  recordErpAudit,
  verifyPasswordPbkdf2,
} from '../security';
import { syncOperatorsToServer } from '../services/qrAttendanceClient';
import { ErpLanguage, ErpUserAccount, ErpUserRole } from '../types';

interface ErpAuthModalProps {
  lang: ErpLanguage;
  users: ErpUserAccount[];
  currentUsername: string;
  currentRole: ErpUserRole;
  onLoginSuccess: (username: string, role: ErpUserRole) => void;
  onUsersUpdated: () => void;
  onClose: () => void;
}

export const ErpAuthModal: React.FC<ErpAuthModalProps> = ({
  lang,
  users,
  currentUsername,
  currentRole,
  onLoginSuccess,
  onUsersUpdated,
  onClose,
}) => {
  const isFirstSetup = users.length === 0;
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('School Administrator');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (isFirstSetup) {
      if (username.trim().length < 3 || password.length < 4) {
        setError(tr(lang, 'ইউজারনেম ও কমপক্ষে ৪ অক্ষরের পাসওয়ার্ড দিন।', 'Provide username & at least 4-character password.'));
        return;
      }
      const salt = generateSaltHex();
      const passwordHash = await hashPasswordPbkdf2(password, salt);
      const newAdmin: ErpUserAccount = {
        id: `usr-${Date.now()}`,
        username: username.trim(),
        fullName: fullName.trim() || 'Administrator',
        role: 'admin',
        passwordHash,
        salt,
        isActive: true,
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
      };
      await erpDb.erpUsers.put(newAdmin);
      void syncOperatorsToServer();
      await recordErpAudit({
        actorUsername: newAdmin.username,
        actorRole: 'admin',
        action: 'login',
        module: 'auth',
        summary: 'Initialized local Administrator account',
      });
      onUsersUpdated();
      onLoginSuccess(newAdmin.username, 'admin');
      onClose();
      return;
    }

    const found = users.find(u => u.username.toLowerCase() === username.trim().toLowerCase());
    if (!found) {
      setError(tr(lang, 'ব্যবহারকারী পাওয়া যায়নি।', 'Account not found.'));
      return;
    }
    if (!found.isActive) {
      setError(tr(lang, 'এই অ্যাকাউন্টটি নিষ্ক্রিয় করা আছে।', 'This account is inactive.'));
      return;
    }
    const ok = await verifyPasswordPbkdf2(password, found.salt, found.passwordHash);
    if (!ok) {
      setError(tr(lang, 'ভুল পাসওয়ার্ড।', 'Incorrect password.'));
      return;
    }
    await erpDb.erpUsers.update(found.id, { lastLoginAt: new Date().toISOString() });
    await recordErpAudit({
      actorUsername: found.username,
      actorRole: found.role,
      action: 'login',
      module: 'auth',
      summary: `Signed in as ${found.role}`,
    });
    onLoginSuccess(found.username, found.role);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-stone-900 dark:text-white">
            <ShieldCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {isFirstSetup
              ? tr(lang, 'অফলাইন অ্যাডমিন অ্যাকাউন্ট সেটআপ', 'Setup Local Administrator')
              : tr(lang, 'ERP ব্যবহারকারী লগইন / পরিবর্তন', 'ERP Account Sign In')}
          </div>
          <button type="button" onClick={onClose} className="text-stone-400 hover:text-stone-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="text-xs text-stone-500 dark:text-slate-400">
          {tr(lang, 'বর্তমান সেশন:', 'Active Session:')} <strong>{currentUsername}</strong> ({currentRole})
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {isFirstSetup && (
            <div>
              <label className="block text-xs font-semibold text-stone-500 mb-1">
                {tr(lang, 'পূর্ণ নাম', 'Full Name')}
              </label>
              <input
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-stone-500 mb-1">
              {tr(lang, 'ইউজারনেম', 'Username')}
            </label>
            <input
              required
              value={username}
              onChange={e => setUsername(e.target.value)}
              placeholder="admin"
              className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-500 mb-1">
              {tr(lang, 'পাসওয়ার্ড (PBKDF2 এনক্রিপ্টেড)', 'Password (PBKDF2 Salted)')}
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>

          {error && <div className="text-xs text-rose-600 font-medium">{error}</div>}

          <button
            type="submit"
            className="w-full py-2.5 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white flex items-center justify-center gap-1.5"
          >
            <Lock className="w-4 h-4" />
            {isFirstSetup
              ? tr(lang, 'অ্যাডমিন তৈরি ও সক্রিয় করুন', 'Create Administrator')
              : tr(lang, 'সাইন ইন করুন', 'Sign In')}
          </button>
        </form>
      </div>
    </div>
  );
};
