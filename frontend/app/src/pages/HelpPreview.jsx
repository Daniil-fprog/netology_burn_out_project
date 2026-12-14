import {
  CalendarOutlined, CheckCircleFilled, ClockCircleOutlined, FileExcelOutlined,
  LeftOutlined, MoonOutlined, RightOutlined, SearchOutlined, ThunderboltOutlined,
} from '@ant-design/icons';

function Choices({ labels, selected }) {
  return (
    <div className="example-choices">
      {labels.map((label) => <span key={label} className={label === selected ? 'example-selected' : undefined}>{label}</span>)}
    </div>
  );
}

function Row({ children, value, active }) {
  return <div className="example-row"><span>{children}</span><strong className={active ? 'example-selected' : undefined}>{value}</strong></div>;
}

function Example({ kind }) {
  switch (kind) {
    case 'today':
      return <><Row value={<CheckCircleFilled />}>Журнал нагрузки</Row><Row active value="Заполнить анкету">Самочувствие</Row></>;
    case 'date':
      return <>
        <div className="example-month"><LeftOutlined />14 декабря 2026<RightOutlined /></div>
        <div className="example-week">{['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map((day, i) => (
          <span key={day} className={i === 0 ? 'example-selected' : undefined}>{day}<b>{14 + i}</b></span>
        ))}</div>
      </>;
    case 'kind':
      return <><Row value="Выходной" active>Вид дня</Row><Row value="0 мин">Всего за день</Row></>;
    case 'work':
      return <><Row value="5 × 45 мин">Проведение уроков</Row><Row value="3 ч 45 мин" active>В школе</Row></>;
    case 'place':
      return <><Row value="30 мин">Проверка работ</Row><Choices labels={['Школа', 'Дом', 'Другое']} selected="Дом" /><Row value="4 ч 15 мин">Всего за день</Row></>;
    case 'copy':
      return <><b><ThunderboltOutlined /> Быстрое заполнение</b><Row active value="Скопировать день">Вчера</Row><Row value="Шаблоны">Каждый понедельник</Row></>;
    case 'phrase':
      return <><b><ThunderboltOutlined /> Ввести текстом</b><Row value="3 ч 45 мин" active>Провела 5 уроков по 45 минут</Row><Row value="30 мин">Проверка работ дома 30 минут</Row></>;
    case 'save':
      return <><Row value="4 ч 15 мин">Итого за день</Row><Choices labels={['Сохранить черновик', 'Завершить день']} selected="Завершить день" /></>;
    case 'cadence':
      return <><b>Анкеты</b><Choices labels={['День', 'Неделя', 'Месяц']} selected="День" /></>;
    case 'scale':
      return <><b>Усталость за сегодня</b><Choices labels={[1, 2, 3, 4, 5]} selected={3} /></>;
    case 'period':
      return <><Row active value="7 дней"><CalendarOutlined /> 8 дек. – 14 дек.</Row><Choices labels={['Анкеты', 'Журналы нагрузки']} selected="Анкеты" /></>;
    case 'response':
      return <><Row active value="Отправлена">14 декабря · День</Row><Row value="3 из 5">Усталость</Row><Row value="2 из 5">Стресс</Row></>;
    case 'export':
      return <><Row value="Декабрь"><CalendarOutlined /> Период</Row><Row active value={<><FileExcelOutlined /> Excel</>}>Анкеты</Row></>;
    case 'periods':
    case 'chart':
      return <>
        {kind === 'periods' ? <Choices labels={['7 дней', '28 дней', '90 дней']} selected="7 дней" />
          : <Choices labels={['Нагрузка', 'Самочувствие']} selected="Самочувствие" />}
        <div className="example-chart">{[68, 46, 85, 55, 72, 24, 12].map((height) => <i key={height} style={{ height: height + '%' }} />)}</div>
      </>;
    case 'school':
      return <><Row value="Лицей № 17" active>Моя школа</Row><b><SearchOutlined /> Физика</b><Row value="Физика">И. Котов</Row></>;
    case 'archive':
      return <><Row value="Архив" active>Школа</Row><Row value="Математика">А. Лебедева</Row></>;
    case 'roster':
      return <><b><SearchOutlined /> Математика</b><Row active value="Работает">Анна Лебедева</Row></>;
    case 'summary':
      return <><Row value="12">Активные педагоги</Row><Choices labels={['Неделя', 'Месяц', 'Квартал']} selected="Месяц" /></>;
    case 'access':
      return <><Choices labels={['Все', 'Требуют настройки']} selected="Требуют настройки" /><Row value="Настроить">Анна Лебедева</Row></>;
    case 'role':
      return <><Row active value="Преподаватель">Роль</Row><Row value="Лицей № 17">Школа</Row><Row value="Математика">Предмет</Row></>;
    case 'types':
      return <><b><SearchOutlined /> Проверка</b><Row value={<CheckCircleFilled />}>Проверка работ</Row></>;
    case 'staffSettings':
      return <><Row value="Вкл." active><MoonOutlined /> Тёмная тема</Row><Row value="Экскурсия">Помощь</Row></>;
    case 'settings':
      return <><Row value="Вкл." active><MoonOutlined /> Тёмная тема</Row><Row value="17:00"><ClockCircleOutlined /> Напоминание</Row></>;
    default:
      return null;
  }
}

export default function HelpPreview({ kind }) {
  return (
    <figure className="help-example">
      <figcaption>Пример</figcaption>
      <div className="example-screen"><Example kind={kind} /></div>
    </figure>
  );
}
