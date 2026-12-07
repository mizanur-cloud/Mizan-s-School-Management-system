import { AcademicCalendarDayOverride, CalendarTrackColor } from '../types';

export interface CalendarTrackCell {
  color: CalendarTrackColor;
  label?: string;
}

export interface AcademicCalendarDaySeed {
  dateKey: string; // YYYY-MM-DD
  month: number; // 1..12
  dayOfMonth: number; // 1..31
  weekdayShort: 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
  dateCellRed: boolean;
  primary: CalendarTrackCell;
  secondary?: CalendarTrackCell; // When the month track is split vertically into 2 sub-columns
  defaultOffDay: boolean;
}

export interface AcademicCalendarMonthMeta {
  month: number; // 1..12
  title: string; // e.g. "January'26"
  daysInMonth: number;
  quarter: 1 | 2 | 3 | 4;
}

export const ACADEMIC_CALENDAR_2026_MONTHS: AcademicCalendarMonthMeta[] = [
  { month: 1, title: "January'26", daysInMonth: 31, quarter: 1 },
  { month: 2, title: "February'26", daysInMonth: 28, quarter: 1 },
  { month: 3, title: "March'26", daysInMonth: 31, quarter: 1 },
  { month: 4, title: "April'26", daysInMonth: 30, quarter: 2 },
  { month: 5, title: "May'26", daysInMonth: 31, quarter: 2 },
  { month: 6, title: "June'26", daysInMonth: 30, quarter: 2 },
  { month: 7, title: "July'26", daysInMonth: 31, quarter: 3 },
  { month: 8, title: "August'26", daysInMonth: 31, quarter: 3 },
  { month: 9, title: "September'26", daysInMonth: 30, quarter: 3 },
  { month: 10, title: "October'26", daysInMonth: 31, quarter: 4 },
  { month: 11, title: "November'26", daysInMonth: 30, quarter: 4 },
  { month: 12, title: "December'26", daysInMonth: 31, quarter: 4 },
];

export const CALENDAR_LEGEND_ITEMS: {
  color: CalendarTrackColor;
  label: string;
  labelBn: string;
}[] = [
  { color: 'blue', label: 'Regular Academic Class / Result / Event', labelBn: 'নিয়মিত ক্লাস ও একাডেমিক কার্যক্রম' },
  { color: 'olive', label: 'Monthly Test / Model Test / Exam', labelBn: 'মাসিক পরীক্ষা, মডেল টেস্ট ও পরীক্ষা' },
  { color: 'red', label: 'Weekly Off / Govt. Holiday / Departure', labelBn: 'সাপ্তাহিক ছুটি ও সরকারি ছুটি' },
  { color: 'yellow', label: 'Long Vacation (Winter / Ramadan / Eid / Puja)', labelBn: 'দীর্ঘ অবকাশ ও ছুটি' },
  { color: 'purple', label: 'Co-Curricular / Sports / Cultural / Olympiad', labelBn: 'সহশিক্ষা, ক্রীড়া, সাংস্কৃতিক ও অলিম্পিয়াড' },
  { color: 'green', label: 'National & Religious Observance Day', labelBn: 'জাতীয় ও ধর্মীয় বিশেষ দিবস' },
  { color: 'lavender', label: 'Academic Council / GB / Parents Meeting', labelBn: 'একাডেমিক কাউন্সিল, জিবি ও অভিভাবক সভা' },
];

interface RawSeedRule {
  from: number;
  to?: number;
  color: CalendarTrackColor;
  label?: string;
  secondaryColor?: CalendarTrackColor;
  secondaryLabel?: string;
  dateCellRed?: boolean;
  defaultOffDay?: boolean;
}

const WEEKDAYS_SHORT: ('Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat')[] = [
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function buildMonthRules(): Record<number, RawSeedRule[]> {
  return {
    // Q1: January, February, March 2026
    1: [
      { from: 1, color: 'yellow', defaultOffDay: true },
      { from: 2, to: 3, color: 'red', defaultOffDay: true },
      { from: 4, to: 7, color: 'yellow', defaultOffDay: true },
      { from: 8, color: 'blue', label: 'Reporting of Female Residential students', defaultOffDay: true },
      { from: 9, color: 'red', label: 'Reporting of Male Residential students', defaultOffDay: true },
      {
        from: 10,
        color: 'lavender',
        label: 'Books & Knowledge Pedia Distribution Festival (play-IX) · 1st Academic Council Meeting',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 11, color: 'blue', label: 'Academic Class Resume' },
      { from: 12, to: 15, color: 'blue' },
      { from: 16, color: 'red', defaultOffDay: true },
      { from: 17, color: 'red', label: '*Shab-E-Miraj', defaultOffDay: true },
      { from: 18, color: 'blue' },
      {
        from: 19,
        to: 20,
        color: 'blue',
        secondaryColor: 'purple',
        secondaryLabel: 'Hand Writing development Week Starts',
      },
      {
        from: 21,
        color: 'blue',
        secondaryColor: 'purple',
        secondaryLabel: 'Hand Writing development Week Ends',
      },
      { from: 22, color: 'olive', label: 'Students Level Test' },
      { from: 23, color: 'red', label: 'Saraswati Puja', defaultOffDay: true },
      { from: 24, color: 'lavender', label: '1st GB Metting', dateCellRed: true, defaultOffDay: true },
      {
        from: 25,
        color: 'blue',
        label: 'House Reallocation & Talent Hunt',
        secondaryColor: 'purple',
        secondaryLabel: 'Sports week Starts',
      },
      { from: 26, to: 27, color: 'blue', secondaryColor: 'purple' },
      {
        from: 28,
        color: 'blue',
        secondaryColor: 'purple',
        secondaryLabel: 'Sports week Ends',
      },
      { from: 29, color: 'purple', label: 'Freshers Reception & Traditional Cake Festival.' },
      { from: 30, color: 'red', defaultOffDay: true },
      {
        from: 31,
        color: 'neutral',
        label: 'Special Parents Meeting of Class V, VIII & X',
        dateCellRed: true,
        defaultOffDay: true,
      },
    ],
    2: [
      { from: 1, color: 'purple', label: 'Annual Sports Starts.' },
      { from: 2, color: 'purple' },
      { from: 3, color: 'purple', label: 'Annual Sports Ends.' },
      { from: 4, color: 'green', label: '*Shub-E-Barat', defaultOffDay: true },
      { from: 5, color: 'blue' },
      { from: 6, color: 'red', defaultOffDay: true },
      { from: 7, color: 'lavender', label: 'Parents Metting (Hostel)', dateCellRed: true, defaultOffDay: true },
      { from: 8, to: 12, color: 'blue' },
      { from: 13, to: 14, color: 'red', defaultOffDay: true },
      { from: 15, color: 'red', label: 'Sri Sri Shibatri Broto', dateCellRed: true, defaultOffDay: true },
      { from: 16, to: 19, color: 'blue' },
      { from: 20, color: 'red', defaultOffDay: true },
      { from: 21, color: 'purple', label: 'International mother language day', dateCellRed: true, defaultOffDay: true },
      {
        from: 22,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '1st Monthly Test Starts (Play-IX)',
      },
      {
        from: 23,
        color: 'purple',
        label: 'Azan, Qirat & Nashid Competition',
        secondaryColor: 'olive',
      },
      { from: 24, to: 26, color: 'blue', secondaryColor: 'olive' },
      { from: 27, color: 'red', defaultOffDay: true },
      {
        from: 28,
        color: 'lavender',
        label: '2nd Academic Council Meeting.',
        secondaryColor: 'olive',
        dateCellRed: true,
        defaultOffDay: true,
      },
    ],
    3: [
      { from: 1, to: 2, color: 'blue', secondaryColor: 'olive' },
      { from: 3, color: 'red', label: 'Shuvo Doljatra', dateCellRed: true, defaultOffDay: true },
      {
        from: 4,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '1st Monthly Test Ends (Play-IX)',
      },
      {
        from: 5,
        color: 'yellow',
        label: 'Ramadan Vacation Starts · Departure of the Residential students',
        defaultOffDay: true,
      },
      { from: 6, to: 7, color: 'red', defaultOffDay: true },
      { from: 8, to: 12, color: 'yellow', defaultOffDay: true },
      { from: 13, to: 14, color: 'red', defaultOffDay: true },
      { from: 15, to: 16, color: 'yellow', defaultOffDay: true },
      { from: 17, color: 'yellow', label: '*Laylat-al-Qadar', defaultOffDay: true },
      { from: 18, to: 19, color: 'yellow', defaultOffDay: true },
      { from: 20, to: 21, color: 'red', defaultOffDay: true },
      { from: 22, to: 25, color: 'yellow', defaultOffDay: true },
      { from: 26, color: 'green', label: 'Celebration of Independence Day', defaultOffDay: true },
      { from: 27, color: 'red', defaultOffDay: true },
      {
        from: 28,
        color: 'lavender',
        label: 'Ramadan Vacation ends. Arrival of Residential students. · 3rd Academic Council Meeting',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 29, color: 'blue', label: 'Academic Class Resume' },
      { from: 30, to: 31, color: 'blue' },
    ],

    // Q2: April, May, June 2026
    4: [
      { from: 1, to: 2, color: 'blue' },
      { from: 3, to: 4, color: 'red', defaultOffDay: true },
      { from: 5, color: 'green', label: 'Easter Sunday', defaultOffDay: true },
      {
        from: 6,
        color: 'olive',
        label: 'Evaluation Test Starts (Play-IX) · 1st Model Test Starts of Class X',
      },
      { from: 7, to: 9, color: 'olive' },
      { from: 10, to: 11, color: 'red', defaultOffDay: true },
      { from: 12, color: 'olive' },
      { from: 13, color: 'green', label: 'Chaytra Sangkranty', defaultOffDay: true },
      { from: 14, color: 'purple', label: 'Celebration of Bengali new year', defaultOffDay: true },
      { from: 15, to: 16, color: 'olive' },
      { from: 17, to: 18, color: 'red', defaultOffDay: true },
      { from: 19, to: 20, color: 'olive' },
      {
        from: 21,
        color: 'olive',
        label: 'Evaluation Test Ends (Play-IX) · 1st Model Test Ends of Class X',
      },
      { from: 22, color: 'blue', label: 'Earth day celebration.' },
      { from: 23, color: 'blue', secondaryColor: 'purple', secondaryLabel: 'Readers Festival' },
      { from: 24, color: 'red', defaultOffDay: true },
      {
        from: 25,
        color: 'lavender',
        label: '4th Academic Council Metting & Evaluation Test Result Analysis.',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 26, to: 27, color: 'blue' },
      { from: 28, color: 'blue', secondaryColor: 'purple', secondaryLabel: 'Free Dental Camp' },
      { from: 29, color: 'blue', label: 'Publication of Evaluation Test Result' },
      { from: 30, color: 'blue', secondaryColor: 'purple', secondaryLabel: 'Math Olympiad' },
    ],
    5: [
      { from: 1, color: 'green', label: 'May day · Buddha Purnima', dateCellRed: true, defaultOffDay: true },
      { from: 2, color: 'red', defaultOffDay: true },
      { from: 3, color: 'purple', label: 'English Carnival' },
      { from: 4, to: 6, color: 'blue' },
      {
        from: 7,
        color: 'blue',
        secondaryColor: 'purple',
        secondaryLabel: 'Birth Celebration of Rabindranath Tagore',
      },
      { from: 8, to: 9, color: 'red', defaultOffDay: true },
      { from: 10, color: 'blue', label: 'International mothers day.' },
      { from: 11, to: 14, color: 'blue' },
      { from: 15, color: 'red', defaultOffDay: true },
      {
        from: 16,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '2nd Monthly Test Starts (Play-IX)',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 17, to: 20, color: 'blue', secondaryColor: 'olive' },
      {
        from: 21,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '2nd Monthly Test Ends (Play-IX)',
      },
      { from: 22, color: 'red', label: 'Departure of the Residential students', defaultOffDay: true },
      { from: 23, color: 'red', defaultOffDay: true },
      {
        from: 24,
        color: 'yellow',
        label: 'Birth Celebration of Kazi Nazrul Islam · Eid ul-Adaha vacation Starts.',
        defaultOffDay: true,
      },
      { from: 25, to: 28, color: 'yellow', defaultOffDay: true },
      { from: 29, to: 30, color: 'red', defaultOffDay: true },
      { from: 31, color: 'yellow', defaultOffDay: true },
    ],
    6: [
      { from: 1, to: 3, color: 'yellow', defaultOffDay: true },
      { from: 4, color: 'yellow', label: 'Eid ul-Adaha vacation ends', defaultOffDay: true },
      { from: 5, color: 'red', label: 'World Environment day', defaultOffDay: true },
      { from: 6, color: 'red', label: 'Arrival of the Residential students', defaultOffDay: true },
      { from: 7, color: 'blue', label: 'Academic Class Resume' },
      { from: 8, to: 11, color: 'blue' },
      { from: 12, to: 13, color: 'red', defaultOffDay: true },
      { from: 14, to: 17, color: 'blue' },
      { from: 18, color: 'purple', label: 'Fruits Festival' },
      { from: 19, color: 'red', defaultOffDay: true },
      { from: 20, color: 'lavender', label: '2nd GB Metting', dateCellRed: true, defaultOffDay: true },
      { from: 21, color: 'blue', label: 'International Fathers day' },
      { from: 22, to: 23, color: 'blue' },
      {
        from: 24,
        color: 'olive',
        label: 'Half Yearly Exam Start (Play-IX) · 2nd Model test starts of Class X',
      },
      { from: 25, color: 'olive' },
      { from: 26, color: 'green', label: '*Ashura', dateCellRed: true, defaultOffDay: true },
      {
        from: 27,
        color: 'lavender',
        label: '6th Academic Council Metting',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 28, to: 30, color: 'olive' },
    ],

    // Q3: July, August, September 2026
    7: [
      { from: 1, to: 2, color: 'olive' },
      { from: 3, to: 4, color: 'red', defaultOffDay: true },
      { from: 5, to: 6, color: 'olive' },
      {
        from: 7,
        color: 'olive',
        label: 'Half Yearly Exam Ends (Play-IX) · 2nd Model Test Ends of Class X',
      },
      { from: 8, to: 9, color: 'blue' },
      { from: 10, color: 'red', defaultOffDay: true },
      {
        from: 11,
        color: 'red',
        label: 'Half Yearly exam(play-IX) & Class X 2nd model test Result Analysis.',
        defaultOffDay: true,
      },
      { from: 12, to: 15, color: 'blue' },
      {
        from: 16,
        color: 'blue',
        label: 'Publication of Half Yearly exam(play-IX) & 2nd model test of Class X Result.',
      },
      { from: 17, color: 'red', defaultOffDay: true },
      {
        from: 18,
        color: 'lavender',
        label: 'Parents Meeting (Non hostel)',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 19, to: 23, color: 'blue' },
      { from: 24, color: 'red', defaultOffDay: true },
      {
        from: 25,
        color: 'lavender',
        label: 'Parents Meeting (Hostel)',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 26, to: 28, color: 'blue' },
      { from: 29, color: 'red', label: 'Ashari Purnima', defaultOffDay: true },
      { from: 30, color: 'blue' },
      { from: 31, color: 'red', defaultOffDay: true },
    ],
    8: [
      {
        from: 1,
        color: 'lavender',
        label: '7th Academic Council Metting',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 2, to: 4, color: 'blue' },
      { from: 5, color: 'red', label: 'July Mass Uprising Day', defaultOffDay: true },
      { from: 6, color: 'blue' },
      { from: 7, to: 8, color: 'red', defaultOffDay: true },
      { from: 9, to: 11, color: 'blue' },
      {
        from: 12,
        color: 'red',
        label: 'Akheri Chaha Shomba · Departure of the Residential students.',
        defaultOffDay: true,
      },
      { from: 13, color: 'yellow', label: 'Autumn Vacation Start', defaultOffDay: true },
      { from: 14, to: 15, color: 'red', defaultOffDay: true },
      {
        from: 16,
        color: 'yellow',
        label: 'Autumn Vacation End · Arrival of the Residential students',
        defaultOffDay: true,
      },
      { from: 17, to: 20, color: 'blue' },
      { from: 21, to: 22, color: 'red', defaultOffDay: true },
      { from: 23, color: 'blue' },
      {
        from: 24,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '3rd Monthly Test Starts (Play-IX) Start.',
      },
      { from: 25, color: 'blue', secondaryColor: 'olive' },
      { from: 26, color: 'green', label: '*Eid-E-Miladunnabi', defaultOffDay: true },
      { from: 27, color: 'blue', secondaryColor: 'olive' },
      { from: 28, color: 'red', defaultOffDay: true },
      {
        from: 29,
        color: 'lavender',
        label: '5th Academic Council Metting',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 30, to: 31, color: 'blue', secondaryColor: 'olive' },
    ],
    9: [
      { from: 1, to: 3, color: 'blue', secondaryColor: 'olive' },
      { from: 4, color: 'red', label: 'Janmashtami', defaultOffDay: true },
      {
        from: 5,
        color: 'lavender',
        label: '8th Academic Council Metting',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 6, color: 'blue', secondaryColor: 'olive' },
      {
        from: 7,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '3rd Monthly Test (Play-IX) End.',
      },
      { from: 8, color: 'blue' },
      { from: 9, color: 'purple', label: 'Celebration of ICON day & Dreams day.' },
      { from: 10, color: 'blue' },
      { from: 11, to: 12, color: 'red', defaultOffDay: true },
      {
        from: 13,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: 'Test Exam of Class X Starts',
      },
      { from: 14, to: 17, color: 'blue', secondaryColor: 'olive' },
      { from: 18, to: 19, color: 'red', defaultOffDay: true },
      { from: 20, color: 'blue', secondaryColor: 'olive' },
      { from: 21, color: 'purple', label: 'Drawing Competition & Exhibition.' },
      { from: 22, color: 'blue', secondaryColor: 'olive' },
      {
        from: 23,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '1st Model Test Scholarship Class V & VIII starts.',
      },
      { from: 24, color: 'red', label: 'Fatiha-E-Iazdaham', defaultOffDay: true },
      { from: 25, to: 26, color: 'red', defaultOffDay: true },
      {
        from: 27,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: 'Test Exam of Class X & 1st Model Test Scholarship Class V & VIII Ends.',
      },
      { from: 28, to: 29, color: 'blue', secondaryColor: 'olive' },
      { from: 30, color: 'purple', label: 'Banglar Mukut Competition' },
    ],

    // Q4: October, November, December 2026
    10: [
      { from: 1, color: 'blue' },
      { from: 2, color: 'red', defaultOffDay: true },
      {
        from: 3,
        color: 'red',
        label: 'Test Exam of Class X, 1st Model Test Scholarship Class V & VIII. Result Analysis.',
        defaultOffDay: true,
      },
      {
        from: 4,
        color: 'blue',
        label: 'Publication of Test Exam of Class X, 1st Model Test Scholarship Class V & VIII Result.',
      },
      { from: 5, color: 'blue', label: "Celebration of World Teachers' Day" },
      {
        from: 6,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '4th Monthly Test Starts (Play-IX)',
      },
      { from: 7, to: 8, color: 'blue', secondaryColor: 'olive' },
      { from: 9, color: 'red', defaultOffDay: true },
      {
        from: 10,
        color: 'lavender',
        label: '9th Academic Council Metting',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 11, to: 14, color: 'blue', secondaryColor: 'olive' },
      {
        from: 15,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '4th Monthly Test Ends (Play-X)',
      },
      { from: 16, color: 'red', label: 'Departure of the Residential students', defaultOffDay: true },
      { from: 17, color: 'lavender', label: '3rd GB Metting', dateCellRed: true, defaultOffDay: true },
      { from: 18, color: 'yellow', label: 'Durga Puja Vacation Starts', defaultOffDay: true },
      { from: 19, to: 22, color: 'yellow', defaultOffDay: true },
      { from: 23, to: 24, color: 'red', defaultOffDay: true },
      {
        from: 25,
        color: 'yellow',
        label: 'Lakshmi Puja · Arrival of the Residential students',
        defaultOffDay: true,
      },
      {
        from: 26,
        color: 'blue',
        secondaryColor: 'purple',
        secondaryLabel: 'Science & Innovation week Starts',
      },
      { from: 27, to: 28, color: 'blue', secondaryColor: 'purple' },
      {
        from: 29,
        color: 'blue',
        secondaryColor: 'purple',
        secondaryLabel: 'Science & Innovation week Ends.',
      },
      { from: 30, color: 'red', defaultOffDay: true },
      {
        from: 31,
        color: 'purple',
        label: 'ICT & Science Olympiad. Science & Innovation Fair.',
        dateCellRed: true,
        defaultOffDay: true,
      },
    ],
    11: [
      { from: 1, color: 'blue' },
      {
        from: 2,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '2nd Model Test Scholarship Class V & VIII starts.',
      },
      { from: 3, to: 4, color: 'blue', secondaryColor: 'olive' },
      {
        from: 5,
        color: 'blue',
        secondaryColor: 'olive',
        secondaryLabel: '2nd Model Test Scholarship Class V & VIII Ends.',
      },
      { from: 6, color: 'red', defaultOffDay: true },
      {
        from: 7,
        color: 'lavender',
        label: '2nd Model Test Scholarship Class V & VIII Result Analysis. Parents Meeting (Hostel)',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 8, to: 12, color: 'blue' },
      { from: 13, color: 'red', defaultOffDay: true },
      {
        from: 14,
        color: 'lavender',
        label: 'Parents Meeting (Non hostel)',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 15, to: 19, color: 'blue' },
      { from: 20, color: 'red', defaultOffDay: true },
      {
        from: 21,
        color: 'lavender',
        label: '10th Academic Council Metting',
        dateCellRed: true,
        defaultOffDay: true,
      },
      { from: 22, to: 26, color: 'blue' },
      { from: 27, to: 28, color: 'red', defaultOffDay: true },
      { from: 29, color: 'olive', label: 'Annual Examination starts (Play-IX)' },
      { from: 30, color: 'olive' },
    ],
    12: [
      { from: 1, to: 3, color: 'olive' },
      { from: 4, color: 'red', defaultOffDay: true },
      { from: 5, color: 'olive', label: '11th Academic Council Metting', dateCellRed: true, defaultOffDay: true },
      { from: 6, to: 10, color: 'olive' },
      { from: 11, color: 'red', defaultOffDay: true },
      { from: 12, color: 'olive', label: 'Annual Examination Ends (Play-IX)', dateCellRed: true, defaultOffDay: true },
      { from: 13, color: 'olive' },
      { from: 14, color: 'olive', label: 'Final Model Test Scholarship Class V & VIII starts.' },
      { from: 15, color: 'olive' },
      { from: 16, color: 'green', label: 'Celebration of Victory day', defaultOffDay: true },
      { from: 17, color: 'olive', label: 'Annual Examination (Play-IX) Result Analysis.' },
      { from: 18, color: 'red', defaultOffDay: true },
      {
        from: 19,
        color: 'olive',
        label: 'Final Model Test Scholarship Class V & VIII Ends. Publication of Annual Examination (Play-IX)',
        dateCellRed: true,
        defaultOffDay: true,
      },
      {
        from: 20,
        color: 'purple',
        label: 'School Convocation & Annual cultural Program. Departure of the Residential students.',
      },
      {
        from: 21,
        color: 'yellow',
        label: 'Publication of Final Model Test Scholarship Class V & VIII Result. Winter Vacation Starts.',
        defaultOffDay: true,
      },
      { from: 22, to: 24, color: 'yellow', defaultOffDay: true },
      { from: 25, color: 'green', label: 'Christmas Day', dateCellRed: true, defaultOffDay: true },
      { from: 26, color: 'red', label: 'Admission test 2027', dateCellRed: true, defaultOffDay: true },
      { from: 27, to: 31, color: 'yellow', defaultOffDay: true },
    ],
  };
}

export function buildAcademicCalendar2026Seeds(): AcademicCalendarDaySeed[] {
  const rulesByMonth = buildMonthRules();
  const days: AcademicCalendarDaySeed[] = [];

  for (const meta of ACADEMIC_CALENDAR_2026_MONTHS) {
    const monthRules = rulesByMonth[meta.month] || [];
    for (let d = 1; d <= meta.daysInMonth; d++) {
      const utc = new Date(Date.UTC(2026, meta.month - 1, d));
      const weekdayShort = WEEKDAYS_SHORT[utc.getUTCDay()];
      const isWeekend = weekdayShort === 'Fri' || weekdayShort === 'Sat';
      const dateKey = `2026-${pad2(meta.month)}-${pad2(d)}`;
      const rule = monthRules.find(r => d >= r.from && d <= (r.to ?? r.from));

      const color: CalendarTrackColor = rule?.color || (isWeekend ? 'red' : 'blue');
      const dateCellRed = Boolean(rule?.dateCellRed ?? (isWeekend || color === 'red'));
      const defaultOffDay = Boolean(
        rule?.defaultOffDay ?? (isWeekend || color === 'red' || color === 'yellow' || color === 'green')
      );

      days.push({
        dateKey,
        month: meta.month,
        dayOfMonth: d,
        weekdayShort,
        dateCellRed,
        primary: {
          color,
          ...(rule?.label ? { label: rule.label } : {}),
        },
        ...(rule?.secondaryColor
          ? {
              secondary: {
                color: rule.secondaryColor,
                ...(rule.secondaryLabel ? { label: rule.secondaryLabel } : {}),
              },
            }
          : {}),
        defaultOffDay,
      });
    }
  }

  return days;
}

export const ACADEMIC_CALENDAR_2026_DAYS: AcademicCalendarDaySeed[] = buildAcademicCalendar2026Seeds();

export const ACADEMIC_CALENDAR_2026_MAP: Record<string, AcademicCalendarDaySeed> = Object.fromEntries(
  ACADEMIC_CALENDAR_2026_DAYS.map(d => [d.dateKey, d])
);

export const DEFAULT_OFF_DATES_2026: string[] = ACADEMIC_CALENDAR_2026_DAYS
  .filter(d => d.defaultOffDay)
  .map(d => d.dateKey);

export function resolveEffectiveCalendarDay(
  seed: AcademicCalendarDaySeed,
  override?: AcademicCalendarDayOverride
): AcademicCalendarDaySeed {
  if (!override) return seed;
  return {
    ...seed,
    dateCellRed: override.dateCellRed !== undefined ? override.dateCellRed : seed.dateCellRed,
    primary: {
      color: override.color || seed.primary.color,
      label: override.label !== undefined ? override.label : seed.primary.label,
    },
    secondary:
      override.secondaryColor !== undefined
        ? {
            color: override.secondaryColor,
            label: override.secondaryLabel !== undefined ? override.secondaryLabel : seed.secondary?.label,
          }
        : override.secondaryLabel !== undefined && seed.secondary
        ? {
            ...seed.secondary,
            label: override.secondaryLabel,
          }
        : seed.secondary,
  };
}
