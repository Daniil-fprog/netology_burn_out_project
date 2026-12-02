import {
  ClockCircleOutlined, SmileOutlined, HistoryOutlined, LineChartOutlined, BankOutlined, TagsOutlined, TeamOutlined,
} from '@ant-design/icons';

const HEADS = ['head', 'group_head'];
const ALL = ['teacher', 'director', ...HEADS, 'system_admin'];

export const sections = [
  { key: 'users', path: '/settings/users', label: 'Пользователи', icon: <TeamOutlined />, roles: ['system_admin'] },
  { key: 'my-workload', path: '/my/workload', label: 'Моя нагрузка', short: 'Нагрузка', icon: <ClockCircleOutlined />, roles: ['teacher'], narrow: true },
  { key: 'my-surveys', path: '/my/surveys', label: 'Анкеты', icon: <SmileOutlined />, roles: ['teacher'], narrow: true },
  { key: 'schools', path: '/schools', label: 'Школы и педагоги', short: 'Школы', icon: <BankOutlined />, roles: ['director', ...HEADS, 'system_admin'] },
  { key: 'history', path: '/history', label: 'История', icon: <HistoryOutlined />, roles: ['teacher', ...HEADS, 'system_admin'] },
  { key: 'analytics', path: '/analytics/teachers', label: 'Аналитика', icon: <LineChartOutlined />, roles: ['teacher', ...HEADS, 'system_admin'] },
  { key: 'work-types', path: '/settings/work-types', label: 'Виды работ', icon: <TagsOutlined />, roles: ALL, group: 'ref' },
];

export const homePath = {
  teacher: '/my/workload',
  director: '/schools',
  head: '/schools',
  group_head: '/schools',
  system_admin: '/settings/users',
};
