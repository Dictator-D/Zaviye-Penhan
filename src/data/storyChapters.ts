/**
 * 1.3.3 part 3: story mode «پاکت‌های سایه» — three chapters threaded through existing season-1 cases.
 * Each chapter: intro → the linked case (normal play; the AI answers strictly from that case's «حقیقت قطعی»)
 * → two clues the player records → a turning-point decision that follows from those clues → conclusion.
 * Narration never contradicts a case's hidden truth: case facts below are taken from the cases themselves.
 * Ids are stable (saved progress refers to them); add chapters at the end, never renumber.
 */
export type StoryStage =
  | { id: string; kind: 'intro'; title: string; text: string }
  | { id: string; kind: 'case'; title: string; text: string; caseId: number }
  | { id: string; kind: 'clue'; title: string; text: string }
  | {
      id: string;
      kind: 'decision';
      title: string;
      prompt: string;
      options: string[];
      correct: number;
      /** shown after the right choice: why it follows from the recorded clues */
      explain: string;
      /** shown after a wrong choice (no penalty) */
      wrongHint: string;
    }
  | { id: string; kind: 'conclusion'; title: string; text: string };

export interface StoryChapter {
  id: string;
  title: string;
  teaser: string;
  caseId: number;
  stages: StoryStage[];
}

export const STORY_TITLE = 'پاکت‌های سایه';

export const STORY_CHAPTERS: StoryChapter[] = [
  {
    id: 'c1',
    title: 'نامه بی‌امضا',
    teaser: 'پاکتی بی‌تمبر زیر در دفترت؛ امضایش فقط یک سایه است.',
    caseId: 5,
    stages: [
      {
        id: 'c1-intro',
        kind: 'intro',
        title: 'نیمه‌شب',
        text: 'نیمه‌شب، پاکتی بی‌تمبر زیر در دفترت پیدا می‌کنی. داخلش فقط یک خط نوشته شده: «اگر واقعاً کارآگاهی، بفهم چرا آن زن سه ساعت در کافه نشست.» امضایی ندارد؛ فقط سایه‌ای کوچک با جوهر کشیده شده.',
      },
      {
        id: 'c1-case',
        kind: 'case',
        title: 'سه ساعت در کافه',
        text: 'پرونده «سه ساعت در کافه» را حل کن. بازپرس فقط بر اساس حقیقت قطعی همین پرونده بله یا نه می‌گوید.',
        caseId: 5,
      },
      {
        id: 'c1-k1',
        kind: 'clue',
        title: 'کیسه شفاف',
        text: 'گارسون کافه می‌گوید زن فنجان مرد را با دستمال برداشت و در کیسه‌ای شفاف گذاشت. روی کیسه نوشته بود: «مدرک — پرونده ۴۱۲».',
      },
      {
        id: 'c1-k2',
        kind: 'clue',
        title: 'یادداشت مدادی',
        text: 'پشت پاکت سایه، با مدادی کم‌رنگ نوشته شده: «مظنون پرونده ۴۱۲ هر جمعه با قطار شب از شهر می‌رود.»',
      },
      {
        id: 'c1-d',
        kind: 'decision',
        title: 'نقطه عطف',
        prompt: 'سایه تو را به کجا می‌فرستد؟',
        options: ['کافه، تا آن زن را پیدا کنی', 'ایستگاه قطار، جایی که مظنون پرونده ۴۱۲ می‌رود', 'اداره پلیس، تا پرونده ۴۱۲ را بخوانی'],
        correct: 1,
        explain: 'یادداشت مدادی صریح است: مظنون پرونده ۴۱۲ با قطار شب از شهر می‌رود.',
        wrongHint: 'به یادداشت پشت پاکت دوباره نگاه کن؛ مقصد همان‌جاست.',
      },
      {
        id: 'c1-end',
        kind: 'conclusion',
        title: 'پایان فصل',
        text: 'زن کافه مأمور مخفی بود و کارش را درست انجام داد؛ حالا نوبت توست. بلیت قطار شب را می‌خری. روی صندلی روبه‌رویت، پاکت دوم سایه منتظر است…',
      },
    ],
  },
  {
    id: 'c2',
    title: 'تاریکی تونل',
    teaser: 'در قطار شب کسی فریاد می‌زند؛ سایه می‌خواهد بدانی چرا.',
    caseId: 11,
    stages: [
      {
        id: 'c2-intro',
        kind: 'intro',
        title: 'قطار شب',
        text: 'قطار شب با صدایی خسته راه می‌افتد. مظنون پرونده ۴۱۲ دو واگن جلوتر نشسته، اما پاکت دوم درباره او نیست: «امشب در این قطار کسی فریاد می‌زند. بفهم چرا.»',
      },
      {
        id: 'c2-case',
        kind: 'case',
        title: 'قطار در تونل',
        text: 'پرونده «قطار در تونل» را حل کن. بازپرس فقط بر اساس حقیقت قطعی همین پرونده بله یا نه می‌گوید.',
        caseId: 11,
      },
      {
        id: 'c2-k1',
        kind: 'clue',
        title: 'گزارش مأمور قطار',
        text: 'مأمور قطار می‌گوید هیچ خطری در تونل یا داخل کوپه نبود؛ فقط تاریکی ناگهانی بود.',
      },
      {
        id: 'c2-k2',
        kind: 'clue',
        title: 'پاکت سوم',
        text: 'در جیب صندلی، پاکت سوم سایه است: نقشه‌ای از ساحل و کنار آن یک علامت: «فانوس — شب طوفان».',
      },
      {
        id: 'c2-d',
        kind: 'decision',
        title: 'نقطه عطف',
        prompt: 'پاکت سوم تو را به کجا می‌خواند؟',
        options: ['بازجویی از مسافری که ترمز را کشید', 'فانوس دریایی ساحل، همان‌جا که «شب طوفان» نوشته شده', 'تعقیب مظنون پرونده ۴۱۲ در ایستگاه بعد'],
        correct: 1,
        explain: 'نقشه ساحل و علامت «فانوس — شب طوفان» مقصد بعدی را نشان می‌دهد.',
        wrongHint: 'پاکت سوم چه چیزی روی نقشه علامت زده بود؟',
      },
      {
        id: 'c2-end',
        kind: 'conclusion',
        title: 'پایان فصل',
        text: 'مرد تازه بینایی‌اش را به دست آورده بود و تاریکی تونل را با نابینایی دوباره اشتباه گرفت. گاهی ترسناک‌ترین تاریکی، یک سوءتفاهم است. قطار به ساحل می‌رسد؛ باد بوی نمک و طوفان می‌دهد.',
      },
    ],
  },
  {
    id: 'c3',
    title: 'فانوس خاموش',
    teaser: 'آخرین پاکت در دست پیرمردی است که کنار فانوس منتظرت مانده.',
    caseId: 8,
    stages: [
      {
        id: 'c3-intro',
        kind: 'intro',
        title: 'ساحل طوفانی',
        text: 'فانوس دریایی ساحل سال‌هاست خاموش است. پیرمردی کنار در ایستاده و می‌گوید منتظرت بوده. آخرین پاکت سایه در دست اوست: «حقیقتِ آن شب را بگو.»',
      },
      {
        id: 'c3-case',
        kind: 'case',
        title: 'چراغ خاموش',
        text: 'پرونده «چراغ خاموش» را حل کن. بازپرس فقط بر اساس حقیقت قطعی همین پرونده بله یا نه می‌گوید.',
        caseId: 8,
      },
      {
        id: 'c3-k1',
        kind: 'clue',
        title: 'دفتر نگهبانی',
        text: 'در دفتر نگهبانی فانوس نوشته شده: «شب طوفان، چراغ را خاموش کردم و خوابیدم.» صفحه بعدی پاره شده است.',
      },
      {
        id: 'c3-k2',
        kind: 'clue',
        title: 'عکس روی دیوار',
        text: 'روی دیوار، عکس قدیمی کشتی‌ای است که روی صخره‌ها شکست؛ زیرش نوشته‌اند: «تنها بازمانده: پسر ناخدا». پیرمرد عکس را لمس می‌کند؛ انگشتانش جوهری است، به همان رنگ سایه روی پاکت‌ها.',
      },
      {
        id: 'c3-d',
        kind: 'decision',
        title: 'نقطه عطف',
        prompt: 'سایه کیست؟',
        options: ['نگهبان فانوس که می‌خواست اعتراف کند', 'پیرمرد دم در؛ همان بازمانده کشتی', 'زن کافه که تو را آزمایش می‌کرد'],
        correct: 1,
        explain: 'جوهر انگشتان پیرمرد همان رنگ سایه پاکت‌هاست و او تنها بازمانده همان کشتی است.',
        wrongHint: 'به دست‌های پیرمرد و نوشته زیر عکس دقت کن.',
      },
      {
        id: 'c3-end',
        kind: 'conclusion',
        title: 'پایان داستان',
        text: 'نگهبان فانوس با خاموش کردن چراغ، کشتی را در طوفان به صخره‌ها فرستاد و صبح فردا خودش را به پلیس معرفی کرد. پسر ناخدا سال‌ها با این حقیقت زندگی کرده بود و می‌خواست کسی آن را بلند بگوید. پرونده ۴۱۲ هم بسته شد: زن کافه با مدرک فنجان، مظنون را در ایستگاه دستگیر کرد. سایه آخرین پاکت را به تو می‌دهد؛ خالی است، جز یک کلمه: «ممنون».',
      },
    ],
  },
];
