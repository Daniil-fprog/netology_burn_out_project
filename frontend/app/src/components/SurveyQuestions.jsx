import { Input } from 'antd';
import dayjs from 'dayjs';
import { colors } from '../theme';

export const SCALE_FG = ['#145A50', '#145A50', '#0E3F38', '#FFFFFF', '#FFFFFF'];
export const CADENCE_LABELS = { daily: 'Ежедневная', weekly: 'Еженедельная', monthly: 'Ежемесячная' };
export const RESPONSE_STATUS = {
  draft: { label: 'черновик', cls: 'st-draft' },
  approved: { label: 'отправлена', cls: 'st-approved' },
  withdrawn: { label: 'отозвана', cls: 'st-deactivated' },
  deactivated: { label: 'деактивирована', cls: 'st-deactivated' },
};

export function consentLabel(response) {
  if (response.consent_revoked_at) return `отозвано ${dayjs(response.consent_revoked_at).format('D MMMM YYYY, HH:mm')}`;
  if (response.consent_given !== true) return 'не дано';
  const date = response.consented_at && dayjs(response.consented_at);
  return date && date.isValid() ? `дано ${date.format('D MMMM YYYY, HH:mm')}` : 'дано (дата не указана)';
}

export function ResponseStatus({ status }) {
  const s = RESPONSE_STATUS[status] ?? { label: status, cls: '' };
  return <span className={`resp-status ${s.cls}`}>{s.label}</span>;
}

export function ScoreSquare({ value, title, size }) {
  const style = size ? { width: size, height: size } : undefined;
  if (value == null) return <span className="score-sq score-sq--empty" style={style} title={title ? `${title}: нет ответа` : undefined}>—</span>;
  return (
    <span className="score-sq" title={title ? `${title}: ${value}` : undefined} style={{ ...style, background: colors.scale[value - 1], color: SCALE_FG[value - 1] }}>
      {value}
    </span>
  );
}

function ScaleQuestion({ q, value, disabled, onChange }) {
  const min = q.min ?? 1;
  const max = q.max ?? 5;
  const values = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  return (
    <fieldset className="survey-q">
      <legend>{q.title}{q.required && <span className="req" aria-hidden="true"> *</span>}</legend>
      <div className="scale-btns" role="radiogroup" aria-label={q.title}>
        {values.map((v, i) => {
          const on = value === v;
          return (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={disabled}
              className={`scale-btn${on ? ' scale-btn--on' : ''}`}
              style={on ? { background: colors.scale[i], color: SCALE_FG[i] } : undefined}
              onClick={() => onChange(v)}
            >
              {v}
            </button>
          );
        })}
      </div>
      {(q.labels?.[min] || q.labels?.[max]) && (
        <div className="scale-labels">
          <span>{q.labels?.[min] && `${min} — ${q.labels[min]}`}</span>
          <span>{q.labels?.[max] && `${max} — ${q.labels[max]}`}</span>
        </div>
      )}
    </fieldset>
  );
}

function ChoiceQuestion({ q, value, disabled, onChange }) {
  return (
    <fieldset className="survey-q">
      <legend>{q.title}{q.required && <span className="req" aria-hidden="true"> *</span>}</legend>
      <div className="chips" role="radiogroup" aria-label={q.title}>
        {q.options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            disabled={disabled}
            className={`chip${value === o.value ? ' chip--on' : ''}`}
            onClick={() => onChange(value === o.value && !q.required ? undefined : o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function TextQuestion({ q, value, disabled, onChange }) {
  const id = `q-${q.id}`;
  return (
    <div className="survey-q">
      <label htmlFor={id} className="survey-label">{q.title}{q.required && <span className="req" aria-hidden="true"> *</span>}</label>
      <Input.TextArea
        id={id}
        rows={4}
        value={value ?? ''}
        maxLength={q.max_length ?? 3000}
        showCount
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Несколько слов своими словами"
      />
      <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>Текст видите только вы.</div>
    </div>
  );
}

export function SurveyForm({ questions, answers, disabled, onChange }) {
  return questions.map((q) => {
    const props = { q, value: answers[q.id], disabled, onChange: (v) => onChange(q.id, v) };
    if (q.type === 'integer_scale') return <ScaleQuestion key={q.id} {...props} />;
    if (q.type === 'single_choice') return <ChoiceQuestion key={q.id} {...props} />;
    return <TextQuestion key={q.id} {...props} />;
  });
}

export const isAnswered = (v) => v !== undefined && v !== null && String(v).trim() !== '';

export function periodLabel(r) {
  if (r.cadence === 'daily') return dayjs(r.assessment_date).format('D MMM YYYY');
  if (r.cadence === 'monthly') return dayjs(r.period_start).format('MMMM YYYY');
  return `${dayjs(r.period_start).format('D MMM')} – ${dayjs(r.period_end).format('D MMM YYYY')}`;
}

export const TONES = {
  negative: { label: 'скорее негативный', short: 'негативный', cls: 'tone--neg' },
  neutral: { label: 'нейтральный', short: 'нейтральный', cls: 'tone--neu' },
  positive: { label: 'скорее позитивный', short: 'позитивный', cls: 'tone--pos' },
};

export function ToneChip({ analyses, short = false }) {
  const list = analyses ?? [];
  if (!list.length) return null;
  const done = list.find((a) => a.status === 'completed' && a.result?.sentiment_label);
  if (!done) {
    if (list.some((a) => a.status === 'failed')) return null;
    return <span className="tone-chip tone--wait">тон оценивается…</span>;
  }
  const t = TONES[done.result.sentiment_label];
  return t ? <span className={`tone-chip ${t.cls}`}>{short ? t.short : t.label}</span> : null;
}
