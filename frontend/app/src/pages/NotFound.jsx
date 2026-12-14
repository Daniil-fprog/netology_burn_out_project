import { CompassOutlined } from '@ant-design/icons';
import { Result, Button } from 'antd';
import { useNavigate } from 'react-router-dom';

export default function NotFound() {
  const navigate = useNavigate();
  return <Result icon={<CompassOutlined />} subTitle="Проверьте адрес или вернитесь к обзору." title="Страница не найдена" extra={<Button type="primary" onClick={() => navigate('/')}>К обзору</Button>} />;
}
