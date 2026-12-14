import {
  AppstoreOutlined, ClockCircleOutlined, SmileOutlined, HistoryOutlined, LineChartOutlined, BankOutlined, TagsOutlined, TeamOutlined, QuestionCircleOutlined,
} from '@ant-design/icons';

const HEADS = ['head', 'group_head'];
const ALL = ['teacher', 'director', ...HEADS, 'system_admin'];

export const sections = [
  { key: 'overview', path: '/overview', label: 'Обзор', icon: <AppstoreOutlined />, roles: ALL },
  { key: 'users', path: '/settings/users', label: 'Пользователи', short: 'Люди', icon: <TeamOutlined />, roles: ['system_admin'] },
  { key: 'my-workload', path: '/my/workload', label: 'Моя нагрузка', short: 'Нагрузка', icon: <ClockCircleOutlined />, roles: ['teacher'] },
  { key: 'my-surveys', path: '/my/surveys', label: 'Анкеты', icon: <SmileOutlined />, roles: ['teacher'] },
  { key: 'schools', path: '/schools', label: 'Школы и педагоги', short: 'Школы', icon: <BankOutlined />, roles: ALL },
  { key: 'history', path: '/history', label: 'История', icon: <HistoryOutlined />, roles: ['teacher', ...HEADS, 'system_admin'] },
  { key: 'analytics', path: '/analytics/teachers', label: 'Аналитика', icon: <LineChartOutlined />, roles: ['teacher', ...HEADS, 'system_admin'] },
  { key: 'work-types', path: '/settings/work-types', label: 'Виды работ', icon: <TagsOutlined />, roles: ALL, group: 'ref' },
  { key: 'help', path: '/help', label: 'Помощь', icon: <QuestionCircleOutlined />, roles: ALL, group: 'ref' },
];

export const homePath = Object.fromEntries(ALL.map((role) => [role, '/overview']));
