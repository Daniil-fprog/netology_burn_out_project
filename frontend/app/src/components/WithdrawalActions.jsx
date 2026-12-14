import { App, Button } from 'antd';
import { useWithdrawResponse } from '../api/queries';
import { useSession } from '../session/SessionContext';
import { dropSurveyDraft, surveyDraftKey } from '../surveys/drafts';

export default function WithdrawalActions({ response, disabled = false }) {
  const { school, teacherId, user } = useSession();
  const { message, modal } = App.useApp();
  const withdraw = useWithdrawResponse(school?.id);
  if (!teacherId || response?.teacher_id !== teacherId || response.school_id !== school?.id) return null;
  const approved = response.status === 'approved';
  if (!approved && !response.consent_given) return null;

  const confirmWithdrawal = (revoke) => modal.confirm({
    title: revoke ? 'Отозвать согласие на обработку этой анкеты?' : 'Отозвать анкету?',
    content: revoke
      ? 'Согласие будет отозвано только для этой анкеты. Ответы сохранятся в базе, но будут скрыты и исключены из аналитики и новых выгрузок. Для новой анкеты потребуется новое согласие.'
      : 'Анкета останется в истории и перестанет учитываться в аналитике. Согласие сохранится. Ответы останутся доступны при отдельной выгрузке отозванных анкет.',
    okText: revoke ? 'Отозвать согласие' : 'Отозвать анкету',
    okButtonProps: { danger: true },
    cancelText: 'Отмена',
    onOk: async () => {
      try {
        await withdraw.mutateAsync({ id: response.id, action: revoke ? 'revoke-consent' : 'withdraw' });
        dropSurveyDraft(surveyDraftKey(user.id, school.id, teacherId, response.survey_code, response.period_start, response.survey_version));
        message.success(revoke ? 'Согласие отозвано' : 'Анкета отозвана');
      } catch (e) {
        message.error(e.message);
      }
    },
  });

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBlock: 12 }}>
      {approved && (
        <Button danger disabled={disabled || withdraw.isPending} onClick={() => confirmWithdrawal(false)}>
          Отозвать анкету
        </Button>
      )}
      {response.consent_given && (
        <Button danger disabled={disabled || withdraw.isPending} onClick={() => confirmWithdrawal(true)}>
          Отозвать согласие
        </Button>
      )}
    </div>
  );
}
