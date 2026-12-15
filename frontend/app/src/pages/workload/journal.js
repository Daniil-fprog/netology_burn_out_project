const HOUR_SCALE = 10_000;
const MILLI_MINUTES_PER_HOUR = 60_000;

export const PLACES = [
  { value: 'school', label: 'Школа' },
  { value: 'home', label: 'Дом' },
  { value: 'other', label: 'Другое' },
];

export function splitDuration(hours) {
  let milliMinutes = Math.round(hours * HOUR_SCALE) * 6;
  const wholeMinutes = Math.round(milliMinutes / 1000) * 1000;
  if (Math.abs(milliMinutes - wholeMinutes) <= 3) milliMinutes = wholeMinutes;
  return {
    hourText: String(Math.floor(milliMinutes / MILLI_MINUTES_PER_HOUR)),
    minuteText: String((milliMinutes % MILLI_MINUTES_PER_HOUR) / 1000).replace('.', ','),
  };
}

export function durationError({ hourText, minuteText, lessonCount, lessonMinutes }) {
  if (lessonCount != null && (!lessonCount || !lessonMinutes)) return 'Укажите число уроков и длительность урока.';
  if (lessonCount * lessonMinutes > 1440) return 'За день можно записать не больше 24 часов.';
  if (!/^\d*$/.test(hourText) || !/^(?:\d+(?:[.,]\d{0,3})?|[.,]\d{1,3})?$/.test(minuteText)) {
    return 'Введите часы и минуты числами.';
  }
  const minutes = Number(minuteText.replace(',', '.'));
  if (minutes >= 60) return 'В поле «Минуты» укажите число меньше 60.';
  if (Number(hourText) * 60 + minutes > 1440) return 'За день можно записать не больше 24 часов.';
  if (!Number(hourText) && Math.round(minutes / 60 * HOUR_SCALE) === 0) return 'Укажите длительность больше нуля.';
  return null;
}

export function readDuration(row) {
  if (durationError(row)) return null;
  const minutes = Number(row.minuteText.replace(',', '.'));
  return Math.round((Number(row.hourText) + minutes / 60) * HOUR_SCALE) / HOUR_SCALE;
}

export function displayDuration(hours) {
  const { hourText, minuteText } = splitDuration(hours);
  if (hourText === '0') return `${minuteText} мин`;
  return minuteText === '0' ? `${hourText} ч` : `${hourText} ч ${minuteText} мин`;
}

export const sumHours = (hours) => hours.reduce((total, value) => total + Math.round(value * HOUR_SCALE), 0) / HOUR_SCALE;

export function formatTime(hours) {
  if (hours == null || !Number.isFinite(Number(hours))) return '—';
  const minutes = Math.round(Math.abs(hours) * 60);
  return (hours < 0 && minutes ? '−' : '') + displayDuration(minutes / 60);
}

export const sumRows = (rows) => sumHours(rows.map((row) => row.workTypeId ? readDuration(row) ?? 0 : 0));

export function lessonTime(count, minutes) {
  const total = Number(count) * Number(minutes);
  const valid = /^\d+$/.test(count) && /^\d+$/.test(minutes) && total > 0 && total <= 1440;
  return {
    lessonCount: count, lessonMinutes: minutes,
    ...(valid ? splitDuration(total / 60) : { hourText: '', minuteText: '' }),
  };
}

export const entryData = ({ workTypeId, ...row }) => ({
  work_type_id: workTypeId,
  duration_hours: readDuration(row),
  location: row.place,
  comment: row.comment.trim() || null,
});

export function recordToken(day) {
  if (!day?.actual) return null;
  const { id, status, comment, entries } = day.actual;
  const values = entries.map((entry) => [entry.id, entry.work_type_id, entry.duration_hours, entry.location, entry.comment]);
  values.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return JSON.stringify([id, status, day.day_type, comment, values]);
}

const patterns = [
  ['substitutions', /(?:^|\s)(?:замен\p{L}*|замещ\p{L}*)/u],
  ['preparation', /(?:^|\s)(?:подготов\p{L}*|готовил\p{L}*|планировал\p{L}*)/u],
  ['grading', /(?:^|\s)(?:провер\p{L}*|оценивал\p{L}*)/u],
  ['documentation', /(?:^|\s)(?:документац\p{L}*|отчет\p{L}*|журнал\p{L}*)/u],
  ['parent_communication', /родител\p{L}*/u],
  ['class_management', /классн\p{L}*\s+(?:час|руковод)\p{L}*/u],
  ['meetings_methodology', /(?:^|\s)(?:совещан\p{L}*|метод\p{L}*|педсовет\p{L}*)/u],
  ['lessons', /(?:^|\s)урок(?:а|ов|ом|е|и|ам|ами|ах)?(?=$|[^\p{L}])/u],
];

const tens = { двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60, семьдесят: 70, восемьдесят: 80, девяносто: 90 };
const numbers = {
  один: 1, одна: 1, одну: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9,
  десять: 10, одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14, пятнадцать: 15,
  шестнадцать: 16, семнадцать: 17, восемнадцать: 18, девятнадцать: 19, полтора: 1.5, полторы: 1.5,
};

const normalize = (text) => text.toLocaleLowerCase('ru').replaceAll('ё', 'е').trim();
const numberValue = (text) => Number(text.replace(',', '.'));
const compoundNumber = new RegExp(`(^|[^\\p{L}])(${Object.keys(tens).join('|')})\\s+(${Object.keys(numbers).filter((word) => Number.isInteger(numbers[word]) && numbers[word] < 10).join('|')})(?=$|[^\\p{L}])`, 'gu');
const wordsToNumbers = (text) => text
  .replace(compoundNumber, (_, boundary, ten, one) => `${boundary}${tens[ten] + numbers[one]}`)
  .replace(/\p{L}+/gu, (word) => numbers[word] ?? tens[word] ?? word);

function parseHours(text) {
  const phrase = wordsToNumbers(text)
    .replace(/(?<!\S)полчаса(?!\p{L})/gu, '30 минут')
    .replace(/(?<!\S)(?:1\s+)?час\s+с\s+половиной(?!\p{L})/gu, '1,5 часа')
    .replace(/(?<!\S)(?<!\d\s+|классный\s+)час(?!\p{L})/gu, '1 час');
  if (/(?:^|\s)[−-]\s*\d/u.test(phrase)) return null;
  const quantity = phrase.match(/(?:^|\s)(\d+)\s+[^\d]+?\s+по\s+(?=\d)/u);
  const duration = quantity ? phrase.slice(quantity.index + quantity[0].length) : phrase;
  const hour = duration.match(/(\d+(?:[.,]\d+)?)\s*(?:час(?:а|ов)?|ч)(?=$|[^\p{L}])/u);
  const minute = duration.match(/(\d+(?:[.,]\d+)?)\s*(?:минут(?:а|ы|у)?|мин)(?=$|[^\p{L}])/u);
  if (!hour && !minute) return null;
  const hours = ((hour ? numberValue(hour[1]) : 0) + (minute ? numberValue(minute[1]) / 60 : 0)) * (quantity ? Number(quantity[1]) : 1);
  return Math.round(hours * HOUR_SCALE) / HOUR_SCALE;
}

function identifyType(text, active) {
  const names = active.filter(({ name }) => {
    const label = normalize(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^\\p{L}])${label}(?:$|[^\\p{L}])`, 'u').test(text);
  });
  if (names.length) return names.length === 1 ? names[0] : undefined;
  const code = patterns.find(([, pattern]) => pattern.test(text))?.[0];
  return active.find((type) => type.code === code);
}

export function parseWorkPhrases(input, workTypes, lessonMinutes) {
  const active = workTypes.filter((type) => type.is_active);
  return input.split(/\n|;|(?<!\d),|,(?!\d)/u).map((fragment) => fragment.trim()).filter(Boolean).map((fragment) => {
    const text = normalize(fragment);
    const type = identifyType(text, active);
    const workTypeId = type?.id;
    let hours = parseHours(text);
    const place = /(?:^|\s)(?:дома|из дома)(?:$|[^\p{L}])/u.test(text) ? 'home'
      : /(?:^|\s)(?:в другом месте|вне школы)(?:$|[^\p{L}])/u.test(text) ? 'other' : 'school';
    if (!workTypeId) return { fragment, error: 'Вид работы не распознан' };
    const count = type.code === 'lessons' && wordsToNumbers(text).match(/^(?:пров[её]л[аи]?\s+)?(\d+)\s+урок(?:а|ов)?(?:\s+(?:дома|в школе|вне школы))?[.!]?$/u)?.[1];
    if (count && !lessonMinutes) return { fragment, needsLessonMinutes: true, error: 'Выберите длительность урока' };
    if (count) hours = readDuration(lessonTime(count, lessonMinutes));
    if (!(hours > 0 && hours <= 24)) return { fragment, error: 'Укажите длительность больше нуля и до 24 часов' };
    return { fragment, workTypeId, hours, place };
  });
}
