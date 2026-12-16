// Quick add test set: notes and the fields the Worker's /parse should give.
// Dates and times are worked out from the moment the eval runs.
// name: words the name must have (has) and day, time or priority words it
// must have dropped (not). label and priority may list more than one
// acceptable answer; label 'other' also needs a custom label in the note's
// language. Notes marked new were added for the label and priority rules.
const pad = n => String(n).padStart(2, '0');
const dateOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function buildTestSet(now = new Date()) {
  const day = n => { const d = new Date(now); d.setDate(d.getDate() + n); return dateOf(d); };
  // First date after today with that weekday (0 = Sunday)
  const weekday = w => day(((w - now.getDay() + 7) % 7) || 7);
  // That weekday in next week, weeks starting on Sunday
  const nextWeek = w => day(7 - now.getDay() + w);
  // A time with no day comes back with no date; the app picks today or tomorrow
  const inTwoHours = new Date(now.getTime() + 2 * 3600 * 1000);
  // Exams, bills, appointments: high when due today or tomorrow, else medium
  const soon = date => (date <= day(1) ? 'high' : 'medium');

  return [
    { names: true, text: 'سلّم تقرير الجامعة بكرة الساعة 3 العصر أولوية عالية', name: { has: ['سلم', 'تقرير', 'الجامعه'], not: ['بكره', 'الساعه', 'العصر', 'اولويه'] }, date: day(1), time: '15:00', label: 'university', priority: 'high' },
    { text: 'gym tomorrow 7pm', name: { has: ['gym'], not: ['tomorrow', '7'] }, date: day(1), time: '19:00', label: 'health', priority: 'low' },
    { text: 'اجتماع مع المدير بعد بكرة الساعة 10 الصبح', name: { has: ['اجتماع', 'المدير'], not: ['بكره', 'الصبح'] }, date: day(2), time: '10:00', label: 'work', priority: 'medium' },
    { names: true, text: 'Call mom tonight', name: { has: ['call', 'mom'], not: ['tonight'] }, date: day(0), time: '21:00', label: 'personal', priority: 'low' },
    { text: 'موعد الدكتور يوم الخميس 4 العصر', name: { has: ['موعد', 'الدكتور'], not: ['الخميس', 'العصر'] }, date: weekday(4), time: '16:00', label: 'health', priority: soon(weekday(4)) },
    { names: true, text: 'Submit the physics assignment Sunday at 11:59 pm, urgent', name: { has: ['submit', 'physics', 'assignment'], not: ['sunday', 'urgent', 'pm'] }, date: weekday(0), time: '23:59', label: 'university', priority: 'high' },
    { names: true, text: 'اشتري أغراض البيت المغرب', name: { has: ['اغراض', 'البيت'], not: ['المغرب'] }, date: null, time: '18:00', label: 'personal', priority: 'medium' },
    { text: 'Team meeting next week at 9am', name: { has: ['team', 'meeting'], not: ['next', 'week', '9'] }, date: day(7), time: '09:00', label: 'work', priority: 'medium' },
    { text: 'ذاكر للاختبار الأسبوع الجاي', name: { has: ['ذاكر', 'للاختبار'], not: ['الاسبوع', 'الجاي'] }, date: day(7), time: null, label: 'university', priority: 'medium' },
    { names: true, text: 'pay the electricity bill tomorrow, not urgent', name: { has: ['electricity', 'bill'], not: ['tomorrow', 'urgent'] }, date: day(1), time: null, label: 'personal', priority: 'low' },
    { text: 'رياضة مشي الليلة الساعة 9', name: { has: ['رياضه', 'مشي'], not: ['الليله', 'الساعه'] }, date: day(0), time: '21:00', label: 'health', priority: 'low' },
    { text: 'Dentist appointment Monday 2:30pm', name: { has: ['dentist', 'appointment'], not: ['monday', '2:30'] }, date: weekday(1), time: '14:30', label: 'health', priority: soon(weekday(1)) },
    { text: 'سلّم المشروع للعميل الساعة ٥ ونص المسا ضروري', name: { has: ['سلم', 'المشروع', 'للعميل'], not: ['الساعه', 'المسا', 'ضروري'] }, date: null, time: '17:30', label: 'work', priority: 'high' },
    { text: 'lecture at 8 tomorrow morning', name: { has: ['lecture'], not: ['tomorrow', 'morning'] }, date: day(1), time: '08:00', label: 'university', priority: 'medium' },
    { text: 'عشاء مع الأهل الجمعة الساعة 8', name: { has: ['عشاء', 'الاهل'], not: ['الجمعه', 'الساعه'] }, date: weekday(5), time: '20:00', label: 'personal', priority: 'low' },
    { names: true, text: 'Renew my car registration in 3 days, medium priority', name: { has: ['renew', 'car', 'registration'], not: ['days', 'priority'] }, date: day(3), time: null, label: 'personal', priority: 'medium' },
    { names: true, text: 'ذكرني أتصل على أحمد بعد ساعتين', name: { has: ['احمد'], not: ['ذكرني', 'ساعتين'] }, date: dateOf(inTwoHours), time: `${pad(inTwoHours.getHours())}:${pad(inTwoHours.getMinutes())}`, timeTolerance: 5, label: 'personal', priority: ['low', 'medium'] },
    { text: 'quiz in statistics on wednesday 12 noon', name: { has: ['quiz', 'statistics'], not: ['wednesday', 'noon'] }, date: weekday(3), time: '12:00', label: 'university', priority: soon(weekday(3)) },
    { names: true, text: 'آخذ الدواء من الصيدلية العصر', name: { has: ['الدواء', 'الصيدليه'], not: ['العصر'] }, date: null, time: '16:00', label: 'health', priority: ['medium', 'high'] },
    { names: true, text: 'Prepare slides for the client meeting Thursday next week, high priority', name: { has: ['slides', 'client'], not: ['thursday', 'next week', 'priority'] }, date: nextWeek(4), time: null, label: 'work', priority: 'high' },
    { text: 'حل واجب الرياضيات اليوم الساعة 11 الليل', name: { has: ['واجب', 'الرياضيات'], not: ['اليوم', 'الساعه', 'الليل'] }, date: day(0), time: '23:00', label: 'university', priority: 'high' },
    { names: true, text: 'Buy a birthday gift for Sara on Saturday', name: { has: ['gift'], not: ['saturday'] }, date: weekday(6), time: null, label: 'personal', priority: ['medium', 'low'] },
    { text: 'تسليم تقرير الشغل الأحد الساعة 9 الصبح مهم', name: { has: ['تسليم', 'تقرير', 'الشغل'], not: ['الاحد', 'الصبح', 'مهم'] }, date: weekday(0), time: '09:00', label: 'work', priority: 'high' },
    { text: 'Watch the new episode', name: { has: ['watch', 'episode'], not: [] }, date: null, time: null, label: ['personal', 'other'], priority: 'low' },
    { text: 'مراجعة المحاضرة الثانية بعد العشا', name: { has: ['مراجعه', 'المحاضره'], not: ['العشا'] }, date: null, time: '20:00', label: 'university', priority: 'medium' },
    { text: 'Gym بكرة الساعة 6 المغرب', name: { has: ['gym'], not: ['بكره', 'المغرب'] }, date: day(1), time: '18:00', label: 'health', priority: 'low' },

    // Label and priority rules: sport, games, family, shopping, bills, doctor, travel, religious and casual plans
    { new: true, names: true, text: 'ذكرني بمباراة برشلونة بكرة الساعة 9 وذكرني قبلها بنص ساعة', name: { has: ['مباراه', 'برشلونه'], not: ['ذكرني', 'بمباراه', 'بكره', 'الساعه', 'قبلها'] }, date: day(1), time: ['09:00', '21:00'], label: ['personal', 'other'], priority: 'low' },
    { new: true, text: 'Watch the Real Madrid game Saturday at 10pm', name: { has: ['real', 'madrid', 'game'], not: ['saturday', '10pm'] }, date: weekday(6), time: '22:00', label: ['personal', 'other'], priority: 'low' },
    { new: true, names: true, text: 'ألعب بلايستيشن مع الشباب الليلة', name: { has: ['بلايستيشن', 'الشباب'], not: ['الليله'] }, date: day(0), time: '21:00', label: ['personal', 'other'], priority: 'low' },
    { new: true, text: 'Football training Tuesday at 5pm', name: { has: ['football', 'training'], not: ['tuesday', '5pm'] }, date: weekday(2), time: '17:00', label: ['health', 'other'], priority: 'low' },
    { new: true, text: 'زيارة جدتي يوم الجمعة العصر', name: { has: ['زياره', 'جدتي'], not: ['الجمعه', 'العصر'] }, date: weekday(5), time: '16:00', label: 'personal', priority: 'low' },
    { new: true, names: true, text: 'Buy new headphones', name: { has: ['buy', 'headphones'], not: [] }, date: null, time: null, label: 'personal', priority: 'low' },
    { new: true, names: true, text: 'سدد فاتورة الجوال بكرة', name: { has: ['فاتوره', 'الجوال'], not: ['بكره'] }, date: day(1), time: null, label: 'personal', priority: 'high' },
    { new: true, names: true, text: 'Pay the internet bill next week', name: { has: ['internet', 'bill'], not: ['next', 'week'] }, date: day(7), time: null, label: 'personal', priority: 'medium' },
    { new: true, text: 'موعد طبيب العيون بكرة الساعة 10 الصبح', name: { has: ['موعد', 'طبيب', 'العيون'], not: ['بكره', 'الصبح'] }, date: day(1), time: '10:00', label: 'health', priority: 'high' },
    { new: true, names: true, text: 'Annual checkup with the doctor in 10 days', name: { has: ['checkup'], not: ['days'] }, date: day(10), time: null, label: 'health', priority: 'medium' },
    { new: true, text: 'Flight to Dubai tomorrow at 7am', name: { has: ['flight', 'dubai'], not: ['tomorrow', '7am'] }, date: day(1), time: '07:00', label: ['personal', 'other'], priority: 'high' },
    { new: true, text: 'عمرة مع العائلة الأسبوع الجاي', name: { has: ['عمره', 'العائله'], not: ['الاسبوع', 'الجاي'] }, date: day(7), time: null, label: ['personal', 'other'], priority: 'medium' },
    { new: true, text: 'قهوة مع الشباب الساعة 5', name: { has: ['قهوه', 'الشباب'], not: ['الساعه'] }, date: null, time: '17:00', label: 'personal', priority: 'low' },
    { new: true, text: 'Movie night with friends Friday at 8', name: { has: ['movie', 'friends'], not: ['friday'] }, date: weekday(5), time: '20:00', label: ['personal', 'other'], priority: 'low' },
    { new: true, names: true, text: 'Watch the Champions League final tonight, important', name: { has: ['champions', 'league', 'final'], not: ['tonight', 'important'] }, date: day(0), time: '21:00', label: ['personal', 'other'], priority: 'high' },
    { new: true, names: true, text: 'Reply to the client email, low priority', name: { has: ['reply', 'client', 'email'], not: ['priority'] }, date: null, time: null, label: 'work', priority: 'low' },

    // Short titles: request and filler words go, the action stays when the object alone loses meaning.
    // is: the titles accepted (compared after the same clean-up as the name)
    { names: true, text: 'ضيف لي مهمة إني أروح النادي الساعة 7 المساء', name: { is: ['النادي'], not: ['ضيف', 'مهمه', 'اني', 'اروح'] }, date: null, time: '19:00', label: 'health', priority: 'low' },
    { names: true, text: 'لازم أروح الاختبار بكرة الساعة 9 الصبح', name: { is: ['الاختبار'], not: ['لازم', 'اروح'] }, date: day(1), time: '09:00', label: 'university', priority: 'high' },
    { names: true, text: 'I need to go to the gym tomorrow at 6pm', name: { is: ['gym'], not: ['need', 'go', 'to'] }, date: day(1), time: '18:00', label: 'health', priority: 'low' },
    { names: true, text: 'سلّم تقرير الجامعة الخميس الساعة 2', name: { is: ['سلم تقرير الجامعه', 'تسليم تقرير الجامعه'], not: [] }, date: weekday(4), time: '14:00', label: 'university', priority: soon(weekday(4)) },
    { names: true, text: 'اتصل على أحمد بكرة العصر', name: { is: ['اتصل على احمد', 'الاتصال باحمد', 'الاتصال على احمد'], not: [] }, date: day(1), time: '16:00', label: 'personal', priority: ['low', 'medium'] },
    { names: true, text: 'أبغى أدفع فاتورة الكهرباء اليوم', name: { is: ['فاتوره الكهرباء', 'دفع فاتوره الكهرباء'], not: ['ابغي', 'ابغى'] }, date: day(0), time: null, label: 'personal', priority: 'high' },
    { names: true, text: 'buy milk and eggs tomorrow evening', name: { is: ['buy milk and eggs'], not: [] }, date: day(1), time: '18:00', label: 'personal', priority: ['medium', 'low'] },
    { names: true, text: 'remind me to call mom on Friday at 5pm', name: { is: ['call mom'], not: ['remind', 'me', 'to'] }, date: weekday(5), time: '17:00', label: 'personal', priority: 'low' },
    { names: true, text: 'أضف مهمة أرجع الكتب للمكتبة بكرة', name: { is: ['الكتب للمكتبه', 'ارجع الكتب للمكتبه', 'ارجاع الكتب للمكتبه', 'ارجاع الكتب'], not: ['اضف', 'مهمه'] }, date: day(1), time: null, label: ['university', 'personal'], priority: ['low', 'medium'] },
    { names: true, text: 'I have to submit the report to the manager on Sunday at 9am', name: { is: ['submit report to manager', 'submit report', 'submit the report', 'report to manager', 'submit report to the manager'], not: ['have'] }, date: weekday(0), time: '09:00', label: 'work', priority: ['medium', 'high'] },
  ];
}

// /suggest: names and the labels and priorities they may get
export const SUGGEST_SET = [
  { name: 'Finish the calculus homework', label: 'university', priority: 'high' },
  { name: 'مراجعة عقد العميل', label: 'work', priority: 'medium' },
  { name: 'حجز موعد أسنان', label: 'health', priority: ['medium', 'high'] },
  { name: 'Buy groceries', label: 'personal', priority: 'medium' },
  { name: 'تسليم مشروع التخرج', label: 'university', priority: 'high' },
  { name: 'Pay rent', label: 'personal', priority: 'high' },
  { name: 'مباراة برشلونة', label: ['personal', 'other'], priority: 'low' },
  { name: 'Play FIFA with friends', label: ['personal', 'other'], priority: 'low' },
  { name: 'سداد فاتورة الكهرباء', label: 'personal', priority: 'high' },
];
