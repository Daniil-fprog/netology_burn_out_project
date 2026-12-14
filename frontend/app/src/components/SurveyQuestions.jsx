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

function scaleColorIndex(value, min, max) {
  if (min === max) return 0;
  return Math.max(0, Math.min(4, Math.round((value - min) * 4 / (max - min))));
}

export function ScoreSquare({ value, title, size, min = 1, max = 5 }) {
  const style = size ? { width: size, height: size } : undefined;
  if (value == null) return <span className="score-sq score-sq--empty" style={style} title={title ? `${title}: нет ответа` : undefined}>—</span>;
  const index = scaleColorIndex(value, min, max);
  return (
    <span className="score-sq" title={title ? `${title}: ${value}` : undefined} style={{ ...style, background: colors.scale[index], color: SCALE_FG[index] }}>
      {value}
    </span>
  );
}

const scaleEndpoints = {
  workload_perception: ['очень лёгкая', 'очень тяжёлая'],
  emotional_exhaustion_today: ['нет', 'очень сильное'],
  recovery_capacity: ['не могу восстановиться', 'легко восстанавливаюсь'],
  control_over_tasks: ['ничего не контролирую', 'полностью контролирую'],
  fatigue_frequency: ['никогда', 'постоянно'],
  emotional_drain_frequency: ['никогда', 'постоянно'],
  weekend_recovery: ['совсем не восстановился', 'полностью восстановился'],
  work_satisfaction: ['очень низкая', 'очень высокая'],
  colleague_support: ['нет поддержки', 'полная поддержка'],
};

function ScaleQuestion({ q, value, disabled, onChange }) {
  const min = q.min ?? 1;
  const max = q.max ?? 5;
  const step = q.step ?? 1;
  const id = questionId(q.id);
  const low = q.labels?.[min] ?? scaleEndpoints[q.id]?.[0];
  const high = q.labels?.[max] ?? scaleEndpoints[q.id]?.[1];
  const values = Array.from({ length: Math.floor((max - min) / step) + 1 }, (_, i) => min + i * step);
  return (
    <fieldset className="survey-q" id={id} tabIndex={-1} disabled={disabled} aria-describedby={`${id}-scale`}>
      <legend>{q.title}{q.required && <span className="req" aria-hidden="true"> *</span>}</legend>
      <div className="mera-scale-guide" id={`${id}-scale`}>
        {low || high ? (
          <>
            <span>{min}{low && ` — ${low}`}</span>
            <span>{max}{high && ` — ${high}`}</span>
          </>
        ) : <span>От {min} до {max}{step > 1 && `, шаг ${step}`}. Чем больше число, тем выше ваша оценка.</span>}
      </div>
      <div className="scale-btns mera-scale-buttons">
        {values.map((v) => {
          const on = value === v;
          const index = scaleColorIndex(v, min, max);
          return (
            <label key={v} className="mera-scale-option">
              <input
                type="radio"
                name={id}
                value={v}
                checked={on}
                aria-label={q.labels?.[v] ? `${v} — ${q.labels[v]}` : undefined}
                onChange={() => onChange(v)}
              />
              <span className={`scale-btn${on ? ' scale-btn--on' : ''}`} style={on ? { background: colors.scale[index], color: SCALE_FG[index] } : undefined}>{v}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function ChoiceQuestion({ q, value, disabled, onChange }) {
  return (
    <fieldset className="survey-q" id={questionId(q.id)} tabIndex={-1} disabled={disabled}>
      <legend>{q.title}{q.required && <span className="req" aria-hidden="true"> *</span>}</legend>
      <div className="chips" role="group" aria-label={q.title}>
        {q.options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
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
  const id = `${questionId(q.id)}-text`;
  return (
    <div className="survey-q" id={questionId(q.id)} tabIndex={-1}>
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
      <div className="mera-field-hint">Текст не отображается в интерфейсе руководителя.</div>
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
export const questionId = (code) => `survey-question-${code}`;

export function isQuestionAnswered(question, value) {
  return isAnswered(value) && (question.type !== 'long_text' || String(value).trim().length >= (question.min_length ?? 1));
}

export function periodLabel(r) {
  if (r.cadence === 'daily') return dayjs(r.assessment_date).format('D MMM YYYY');
  if (r.cadence === 'monthly') return dayjs(r.period_start).format('MMMM YYYY');
  const start = dayjs(r.period_start);
  const end = dayjs(r.period_end);
  return `${start.format(start.year() === end.year() ? 'D MMM' : 'D MMM YYYY')} – ${end.format('D MMM YYYY')}`;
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
