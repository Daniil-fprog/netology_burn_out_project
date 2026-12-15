import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useCompletion } from '../../api/queries';
import { workloadApi } from '../../api/endpoints';
import { formatTime } from '../workload/journal';
import { loadJournalPages, schoolSummary } from './metrics';

export function useSchoolSummary(schoolId, range, enabled = true) {
  const journals = useQuery({
    queryKey: ['schools', schoolId, 'daily', 'overview', range],
    queryFn: ({ signal }) => loadJournalPages((page) =>
      workloadApi.daily(schoolId, { ...range, page, sort: 'date_asc', pageSize: 200 }, { signal })),
    enabled, staleTime: 30_000,
  });
  const surveys = useCompletion(schoolId, range, { enabled });
  const data = useMemo(() => {
    if (journals.data && surveys.data && !surveys.isPlaceholderData) {
      return schoolSummary(journals.data, surveys.data.items);
    }
  }, [journals.data, surveys.data, surveys.isPlaceholderData]);
  const failed = [journals, surveys].filter((query) => query.isError || query.isPaused);
  return {
    data, isPending: !data, isError: failed.length > 0,
    refetch: () => failed.forEach((query) => query.refetch()),
  };
}

const percent = (value) => value == null ? '—' : Math.round(value * 100) + '%';
const indicators = [
  ['hours', 'Всего часов', formatTime],
  ['mean', 'На педагога', formatTime],
  ['home', 'Доля дома', percent],
  ['journals', 'Журналы', percent],
  ['coverage', 'Анкеты', percent],
];

export function SchoolMetrics({ data, before, compact = false }) {
  const notes = {
    hours: 'С учётом черновиков', mean: 'С записями · ' + data.logged,
    home: 'От всех часов', journals: data.days + ' из ' + data.expectedDays + ' по будням',
    coverage: data.surveys + ' из ' + data.expectedSurveys + ' ожидаемых',
  };
  return (
    <div className="overview-metrics">
      {indicators.map(([key, title, format]) => (
        <div key={key}>
          <span>{title}</span>
          <strong>{format(data[key])}</strong>
          {!compact && <small>{notes[key]}</small>}
          {before && <small className="overview-before">Было {format(before[key])}</small>}
        </div>
      ))}
    </div>
  );
}
