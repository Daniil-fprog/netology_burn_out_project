import dayjs from 'dayjs';
import { Alert, Button, Grid, Skeleton } from 'antd';
import { useSurvey } from '../../api/queries';
import { ScoreSquare, periodLabel } from '../../components/SurveyQuestions';
import { surveyGroups } from './metrics';

function SurveyTables({ schoolId, entries }) {
  const { sm, md, xl, xxl } = Grid.useBreakpoint();
  const first = entries[0];
  const weekly = first.cadence === 'weekly';
  const title = weekly ? 'Еженедельные анкеты' : 'Ежемесячные анкеты';
  const survey = useSurvey(schoolId, first.survey_code, first.survey_version);
  if (survey.isError || survey.isPaused) {
    return <Alert type="warning" message={`${title} недоступны`} action={<Button onClick={() => survey.refetch()}>Повторить</Button>} />;
  }
  if (survey.isPending) return <Skeleton active />;
  const questions = survey.data.questions.filter((q) => q.type === 'integer_scale');
  const size = xxl ? 14 : xl ? 10 : md ? 7 : sm ? 5 : 3;
  return (
    <section className="survey-block">
      <h3>{title} <span className="muted">· {entries.length}</span></h3>
      {surveyGroups(entries, size).map((group) => (
        <table className="survey-matrix" key={group[0].id} aria-label={title}>
          <thead>
            <tr>
              <th scope="col">{weekly ? 'Неделя с' : 'Месяц'}</th>
              {group.map((entry) => (
                <th scope="col" key={entry.id} title={periodLabel(entry)}>
                  <time dateTime={entry.period_start}>
                    {dayjs(entry.period_start).format(weekly ? 'DD.MM' : 'MMM')}
                    <small>{dayjs(entry.period_start).format('YYYY')}</small>
                  </time>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {questions.map(({ id, title, min, max }) => (
              <tr key={id}>
                <th scope="row">{title}</th>
                {group.map((entry) => (
                  <td key={entry.id}><ScoreSquare value={entry.answers[id]} title={periodLabel(entry)} min={min} max={max} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </section>
  );
}

export default function LongerSurveys({ schoolId, entries }) {
  const templates = new Map();
  for (const entry of entries) {
    const key = JSON.stringify([entry.survey_code, entry.survey_version]);
    if (!templates.has(key)) templates.set(key, []);
    templates.get(key).push(entry);
  }
  if (!templates.size) return <div className="muted">За период нет отправленных еженедельных и ежемесячных анкет.</div>;
  return Array.from(templates, ([key, group]) => <SurveyTables key={key} schoolId={schoolId} entries={group} />);
}
