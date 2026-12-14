import { ErpLanguage } from './types';

export interface BilingualText {
  bn: string;
  en: string;
}

export const SIDEBAR_LABELS: Record<string, BilingualText> = {
  dashboard: { bn: 'ড্যাশবোর্ড', en: 'Dashboard' },
  'smart-management': { bn: 'স্মার্ট রুটিন ম্যানেজমেন্ট', en: 'Smart Routine Management' },
  students: { bn: 'শিক্ষার্থী তথ্য (Student Info)', en: 'Student Directory' },
  staff: { bn: 'শিক্ষকমণ্ডলী ও কর্মচারী', en: 'Teachers & Staff' },
  attendance: { bn: 'উপস্থিতি ও স্মার্ট স্ক্যানার', en: 'Attendance & Scanners' },
  'qr-scanner': { bn: 'স্মার্ট QR স্ক্যানার', en: 'Smart QR Scanner' },
  'ocr-scanner': { bn: 'স্মার্ট ID ক্যামেরা স্ক্যানার', en: 'Smart ID Camera Scanner' },
  'face-scanner': { bn: 'AI ফেস রিকগনিশন হাজিরা', en: 'AI Face Attendance' },
  exams: { bn: 'পরীক্ষা ও মূল্যায়ন', en: 'Examinations' },
  'mark-entry': { bn: 'শিক্ষক নম্বর এন্ট্রি পোর্টাল', en: 'Teacher Mark Entry' },
  results: { bn: 'ফলাফল ও ট্যাবুলেশন', en: 'Results & Tabulation' },
  'result-designer': { bn: 'একাডেমিক ট্রান্সক্রিপ্ট ডিজাইন', en: 'Transcript Designer' },
  'class-routine': { bn: 'ক্লাস রুটিন', en: 'Class Routine' },
  'live-routine': { bn: 'লাইভ ক্লাস মনিটর', en: 'Live Class Monitor' },
  'exam-routine': { bn: 'পরীক্ষার সময়সূচি', en: 'Exam Schedule' },
  'seat-plan': { bn: 'পরীক্ষার আসন বিন্যাস', en: 'Exam Seat Plan' },
  'admit-card': { bn: 'প্রবেশপত্র (Admit Card)', en: 'Admit Card' },
  'id-card': { bn: 'ডিজিটাল আইডি কার্ড', en: 'Digital ID Card' },
  fees: { bn: 'বেতন ও ফি কালেকশন', en: 'Fees & Accounts' },
  certificates: { bn: 'প্রশংসাপত্র ও ছাড়পত্র (TC)', en: 'Certificates & TC' },
  homework: { bn: 'দৈনিক বাড়ির কাজ', en: 'Daily Homework' },
  'learning-tracker': { bn: 'শিখন মূল্যায়ন ট্র্যাকার', en: 'Learning Evaluation' },
  'admission-register': { bn: 'ভর্তি রেজিস্টার', en: 'Admission Register' },
  'scholarship-register': { bn: 'বৃত্তি ও মেধা তালিকা', en: 'Scholarship Register' },
  notices: { bn: 'ডিজিটাল নোটিশ বোর্ড', en: 'Notice Board' },
  reports: { bn: 'প্রাতিষ্ঠানিক রিপোর্ট', en: 'Reports Center' },
  'document-center': { bn: 'ডকুমেন্ট ইমপোর্ট ও ডাটা', en: 'Document Center' },
  'control-panel': { bn: 'অ্যাডমিন কন্ট্রোল প্যানেল', en: 'Admin Control Panel' },
  'security-audit': { bn: 'সিকিউরিটি ও অডিট রিপোর্ট', en: 'Security & Audit' },
  settings: { bn: 'প্রতিষ্ঠান ও ওয়েব সেটিংস', en: 'Institution Settings' },
  backup: { bn: 'ডাটা ব্যাকআপ ও রিস্টোর', en: 'Backup & Restore' },
};

export function tr(lang: ErpLanguage, bn: string, en: string): string {
  return lang === 'bn' ? bn : en;
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export function toBanglaDigits(input: string | number): string {
  return String(input).replace(/\d/g, d => BN_DIGITS[Number(d)] || d);
}

export function formatNum(input: string | number, lang: ErpLanguage): string {
  return lang === 'bn' ? toBanglaDigits(input) : String(input);
}

const BN_ONES = [
  '', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়',
  'দশ', 'এগারো', 'বারো', 'তেরো', 'চৌদ্দ', 'পনেরো', 'ষোল', 'সতেরো', 'আঠারো', 'উনিশ',
  'বিশ', 'একুশ', 'বাইশ', 'তেইশ', 'চব্বিশ', 'পঁচিশ', 'ছাব্বিশ', 'সাতাশ', 'আঠাশ', 'উনত্রিশ',
  'ত্রিশ', 'একত্রিশ', 'বত্রিশ', 'তেত্রিশ', 'চৌত্রিশ', 'পঁয়ত্রিশ', 'ছত্রিশ', 'সাঁইত্রিশ', 'আটত্রিশ', 'উনচল্লিশ',
  'চল্লিশ', 'একচল্লিশ', 'বিয়াল্লিশ', 'তেতাল্লিশ', 'চুয়াল্লিশ', 'পঁয়তাল্লিশ', 'ছেচল্লিশ', 'সাতচল্লিশ', 'আটচল্লিশ', 'উনপঞ্চাশ',
  'পঞ্চাশ', 'একান্ন', 'বাহান্ন', 'তিপ্পান্ন', 'চুয়ান্ন', 'পঞ্চান্ন', 'ছাপ্পান্ন', 'সাতান্ন', 'আটান্ন', 'উনষাট',
  'ষাট', 'একষট্টি', 'বাষট্টি', 'তেষট্টি', 'চৌষট্টি', 'পঁয়ষট্টি', 'ছেষট্টি', 'সাতষট্টি', 'আটষট্টি', 'উনসত্তর',
  'সত্তর', 'একাত্তর', 'বাহাত্তর', 'তিয়াত্তর', 'চুয়াত্তর', 'পঁচাত্তর', 'ছিয়াত্তর', 'সাতাত্তর', 'আটাত্তর', 'উনআশি',
  'আশি', 'একাশি', 'বিরাশি', 'তিরাশি', 'চুরাশি', 'পঁচাশি', 'ছিয়াশি', 'সাতাশি', 'আটাশি', 'উননব্বই',
  'নব্বই', 'একানব্বই', 'বিরানব্বই', 'তিরানব্বই', 'চুরানব্বই', 'পঁচানব্বই', 'ছিয়ানব্বই', 'সাতানব্বই', 'আটানব্বই', 'নিরানব্বই',
];

export function numberToBanglaWords(amount: number): string {
  const n = Math.floor(Math.max(0, amount));
  if (n === 0) return 'শূন্য টাকা মাত্র';

  const parts: string[] = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const hundred = Math.floor((n % 1000) / 100);
  const rest = n % 100;

  if (crore > 0) parts.push(`${crore < 100 ? BN_ONES[crore] : numberToBanglaWords(crore).replace(' টাকা মাত্র', '')} কোটি`);
  if (lakh > 0) parts.push(`${BN_ONES[lakh]} লক্ষ`);
  if (thousand > 0) parts.push(`${BN_ONES[thousand]} হাজার`);
  if (hundred > 0) parts.push(`${BN_ONES[hundred]} শত`);
  if (rest > 0) parts.push(BN_ONES[rest]);

  return `${parts.join(' ')} টাকা মাত্র`;
}

const EN_BELOW_20 = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const EN_TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function enUnder1000(n: number): string {
  if (n === 0) return '';
  if (n < 20) return EN_BELOW_20[n];
  if (n < 100) return EN_TENS[Math.floor(n / 10)] + (n % 10 ? ` ${EN_BELOW_20[n % 10]}` : '');
  return `${EN_BELOW_20[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${enUnder1000(n % 100)}` : ''}`;
}

export function numberToEnglishWords(amount: number): string {
  const n = Math.floor(Math.max(0, amount));
  if (n === 0) return 'Zero Taka Only';
  const parts: string[] = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;

  if (crore > 0) parts.push(`${enUnder1000(crore)} Crore`);
  if (lakh > 0) parts.push(`${enUnder1000(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${enUnder1000(thousand)} Thousand`);
  if (rest > 0) parts.push(enUnder1000(rest));

  return `${parts.join(' ')} Taka Only`;
}
