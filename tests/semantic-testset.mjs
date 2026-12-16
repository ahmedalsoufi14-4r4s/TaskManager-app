// Bilingual test set for smart (semantic) search: 42 tasks and 28 queries.
// expected: must be found, and should be in the top 3
// ok:       related, fine to show, never counted as wrong
// anything else shown for a query counts as a wrong result.

export const TASKS = [
  // University
  { id: 'u1', name: 'Finish assignment', label: 'university' },
  { id: 'u2', name: 'واجب الرياضيات', label: 'university' },
  { id: 'u3', name: 'Study for the physics midterm', label: 'university' },
  { id: 'u4', name: 'مذاكرة لامتحان الكيمياء بكرة', label: 'university' },
  { id: 'u5', name: 'Submit lab report', label: 'university' },
  { id: 'u6', name: 'تسليم الـ assignment للدكتور أحمد', label: 'university' },
  { id: 'u7', name: 'Read chapter 5 of the history book', label: 'university' },
  { id: 'u8', name: 'محاضرة البرمجة الساعة ٩', label: 'university' },
  { id: 'u9', name: 'Group project meeting for the database course', label: 'university' },
  // Work
  { id: 'w1', name: 'Send the weekly report to the manager', label: 'work' },
  { id: 'w2', name: 'اجتماع مع الفريق', label: 'work' },
  { id: 'w3', name: 'Reply to client emails', label: 'work' },
  { id: 'w4', name: 'تحضير عرض تقديمي للعميل', label: 'work' },
  { id: 'w5', name: 'Fix the login bug', label: 'work' },
  { id: 'w6', name: 'ميتنج مع المدير بكرة الصبح', label: 'work' },
  // Health
  { id: 'h1', name: 'موعد المستشفى', label: 'health' },
  { id: 'h2', name: 'تمرين في النادي', label: 'health' },
  { id: 'h3', name: 'Take vitamins', label: 'health' },
  { id: 'h4', name: 'Dentist checkup', label: 'health' },
  { id: 'h5', name: 'اشتري دوا الضغط من الصيدلية', label: 'health' },
  { id: 'h6', name: 'Go for a 5 km run', label: 'health' },
  { id: 'h7', name: 'حجز موعد عند دكتور العيون', label: 'health' },
  { id: 'h8', name: 'Yoga class', label: 'health' },
  // Personal, home, bills, travel
  { id: 'p1', name: 'دفع فاتورة الكهرباء', label: 'personal' },
  { id: 'p2', name: 'Pay internet bill', label: 'personal' },
  { id: 'p3', name: 'Buy groceries', label: 'personal' },
  { id: 'p4', name: 'اشتري خبز وحليب', label: 'personal' },
  { id: 'p5', name: 'Call mom', label: 'personal' },
  { id: 'p6', name: 'عيد ميلاد أختي', label: 'personal' },
  { id: 'p7', name: 'Clean the kitchen', label: 'personal' },
  { id: 'p8', name: 'غسيل السيارة', label: 'personal' },
  { id: 'p9', name: 'Renew passport', label: 'personal' },
  { id: 'p10', name: 'تجديد رخصة القيادة', label: 'personal' },
  { id: 'p11', name: 'Book flight tickets to Dubai', label: 'Travel' },
  { id: 'p12', name: 'حجز فندق في إسطنبول', label: 'سفر' },
  { id: 'p13', name: 'Water the plants', label: 'personal' },
  { id: 'p14', name: 'Pick up the kids from school', label: 'personal' },
  { id: 'p15', name: 'Fix the bathroom sink', label: 'Home' },
  { id: 'p16', name: 'تصليح المكيف', label: 'البيت' },
  { id: 'p17', name: 'Pay rent', label: 'personal' },
  { id: 'p18', name: 'Watch the football match', label: 'Fun' },
  { id: 'p19', name: 'قراءة رواية', label: 'personal' },
];

const UNI = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9'];
const WORK = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'];
const HEALTH = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8'];

export const QUERIES = [
  { q: 'university stuff', expected: ['u1', 'u2'], ok: UNI },
  { q: 'أشياء الجامعة', expected: ['u1', 'u2'], ok: UNI },
  { q: 'gym', expected: ['h2'], ok: ['h6', 'h8'] },
  { q: 'doctor', expected: ['h1', 'h7'], ok: ['h4', 'h5', 'u6', 'h3'] },
  { q: 'pay bills', expected: ['p1', 'p2'], ok: ['p17'] },
  { q: 'homework', expected: ['u2', 'u1'], ok: UNI },
  { q: 'exam', expected: ['u3', 'u4'], ok: UNI },
  { q: 'امتحان', expected: ['u3', 'u4'], ok: UNI },
  { q: 'meeting', expected: ['w2', 'w6', 'u9'], ok: WORK },
  { q: 'اجتماع', expected: ['w2', 'w6', 'u9'], ok: WORK },
  { q: 'shopping', expected: ['p3', 'p4'], ok: ['h5'] },
  { q: 'تسوق', expected: ['p3', 'p4'], ok: ['h5'] },
  { q: 'medicine', expected: ['h5', 'h3'], ok: HEALTH },
  { q: 'دواء', expected: ['h5'], ok: HEALTH },
  { q: 'exercise', expected: ['h2', 'h6'], ok: ['h8'] },
  { q: 'رياضة', expected: ['h2', 'h6'], ok: ['h8', 'p18', 'u2'] },
  { q: 'travel', expected: ['p11', 'p12'], ok: ['p9'] },
  { q: 'سفر', expected: ['p11', 'p12'], ok: ['p9'] },
  { q: 'family', expected: ['p5', 'p6'], ok: ['p14'] },
  { q: 'عائلة', expected: ['p5', 'p6'], ok: ['p14'] },
  { q: 'car', expected: ['p8', 'p10'], ok: [] },
  { q: 'house chores', expected: ['p7', 'p15', 'p16'], ok: ['p13', 'p8'] },
  { q: 'شغل البيت', expected: ['p7', 'p15', 'p16'], ok: ['p13', 'p8'] },
  { q: 'programming', expected: ['w5', 'u8'], ok: ['u9'] },
  { q: 'presentation', expected: ['w4'], ok: WORK },
  { q: 'groceries', expected: ['p3', 'p4'], ok: ['h5'] },
  // Nothing in the list is related
  { q: 'dinosaur fossils', expected: [], ok: [] },
  { q: 'حديقة الحيوانات', expected: [], ok: [] },
];
