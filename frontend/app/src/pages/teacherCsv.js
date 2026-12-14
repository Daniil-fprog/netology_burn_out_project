const HEADER_NAMES = {
  external_id: ['external_id', 'код', 'код педагога', 'код в школе'],
  full_name: ['full_name', 'фио', 'ф.и.о.', 'имя'],
  subject: ['subject', 'предмет'],
};

export function decodeTeacherCsv(bytes) {
  const view = new Uint8Array(bytes);
  if (view[0] === 0xff && view[1] === 0xfe) return new TextDecoder('utf-16le').decode(view);
  if (view[0] === 0xfe && view[1] === 0xff) return new TextDecoder('utf-16be').decode(view);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(view);
  } catch {
    return new TextDecoder('windows-1251').decode(view);
  }
}

function readRows(text, delimiter, firstLine) {
  const rows = [];
  let fields = [];
  let field = '';
  let quoted = false;
  let closedQuote = false;
  let line = firstLine;
  let rowLine = line;

  function finishRow() {
    if ([...fields, field].some((value) => value.trim())) rows.push({ line: rowLine, fields: [...fields, field] });
    fields = [];
    field = '';
    closedQuote = false;
  }

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        field += char;
        index += 1;
      } else if (quoted) {
        quoted = false;
        closedQuote = true;
      } else if (!field.trim() && !closedQuote) {
        field = '';
        quoted = true;
      } else {
        throw new Error(`Проверьте кавычки в строке ${line}.`);
      }
    } else if (char === '\n') {
      line += 1;
      if (quoted) {
        field += char;
      } else {
        finishRow();
        rowLine = line;
      }
    } else if (!quoted && char === delimiter) {
      fields.push(field);
      field = '';
      closedQuote = false;
    } else if (!closedQuote || quoted) {
      field += char;
    } else if (char.trim()) {
      throw new Error(`После закрывающей кавычки в строке ${line} нужен разделитель.`);
    }
  }
  if (quoted) throw new Error(`Закройте кавычки в строке ${rowLine}.`);
  finishRow();
  return rows;
}

function headerPositions(fields) {
  const names = fields.map((name) => name.trim().replace(/^"|"$/g, '').toLocaleLowerCase('ru'));
  return Object.fromEntries(Object.entries(HEADER_NAMES).map(([key, aliases]) => [key, names.findIndex((name) => aliases.includes(name))]));
}

export function parseTeacherCsv(source, knownCodes = new Set()) {
  let text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const separator = text.match(/^sep=([;,\t])\s*\n/i);
  if (separator) text = text.slice(separator[0].length);
  const headerLine = text.split('\n').find((line) => line.trim()) ?? '';
  const delimiters = separator ? [separator[1]] : [';', ',', '\t'];
  const delimiter = delimiters.find((candidate) => {
    const columns = headerPositions(headerLine.split(candidate));
    return columns.external_id >= 0 && columns.subject >= 0;
  });
  if (!delimiter) throw new Error('Добавьте столбцы «Код» и «Предмет» в первую строку CSV.');

  const [header, ...records] = readRows(text, delimiter, separator ? separator[0].split('\n').length : 1);
  if (!records.length) throw new Error('В файле нет строк с педагогами.');
  const columns = headerPositions(header.fields);
  const codes = new Set();

  return records.map(({ line, fields }) => {
    const external_id = fields[columns.external_id]?.trim() ?? '';
    const full_name = fields[columns.full_name]?.trim() || null;
    const subject = fields[columns.subject]?.trim() ?? '';
    const errors = [];
    if (fields.length !== header.fields.length) errors.push('Число значений не совпадает с заголовком.');
    if (!external_id || external_id.length > 80) errors.push('Код должен содержать от 1 до 80 символов.');
    if (!subject || subject.length > 150) errors.push('Предмет должен содержать от 1 до 150 символов.');
    if (full_name?.length > 255) errors.push('ФИО должно содержать не более 255 символов.');
    if (external_id && knownCodes.has(external_id)) errors.push('В школе уже есть педагог с таким кодом.');
    if (external_id && codes.has(external_id)) errors.push('Этот код повторяется в файле.');
    if (external_id) codes.add(external_id);
    return { line, external_id, full_name, subject, errors, state: errors.length ? 'invalid' : 'ready' };
  });
}
