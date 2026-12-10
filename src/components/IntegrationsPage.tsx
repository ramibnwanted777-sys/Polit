import React, { useState } from 'react';
import { CheckCircle2, HelpCircle, Link2, Shield, Unlink } from 'lucide-react';
import type { ChannelIntegration, ChannelType, Language, NavSectionId } from '../shared/types';
import type { WorkspaceState } from '../data/demoSeed';
import { getTranslations } from '../shared/i18n';
import { Button, Card, InputField, Modal, StatusLabel } from './ui/Primitives';

interface IntegrationsPageProps {
  workspace: WorkspaceState;
  language: Language;
  onUpdateWorkspace: (updater: (prev: WorkspaceState) => WorkspaceState) => void;
  onStartTour: (section: NavSectionId) => void;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const IntegrationsPage: React.FC<IntegrationsPageProps> = ({
  workspace,
  language,
  onUpdateWorkspace,
  onStartTour,
  onToast,
}) => {
  const t = getTranslations(language);
  const [connectChannel, setConnectChannel] = useState<ChannelType | null>(null);
  const [accessToken, setAccessToken] = useState('');
  const [pageOrPhoneId, setPageOrPhoneId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const updateIntegration = (
    channel: ChannelType,
    patch: Partial<ChannelIntegration>
  ) => {
    onUpdateWorkspace((prev) => ({
      ...prev,
      integrations: prev.integrations.map((i) =>
        i.channel === channel ? { ...i, ...patch, updatedAt: new Date().toISOString() } : i
      ),
    }));
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectChannel) return;
    setBusy(connectChannel);
    try {
      const res = await fetch(`/api/integrations/${connectChannel}/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: workspace.business.id,
          accessToken,
          pageOrPhoneId,
          appSecret,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        updateIntegration(connectChannel, {
          status: 'error',
          lastError: data.error || 'Meta API connection check failed.',
        });
        onToast(data.error || 'Verification failed. Channel remains disconnected.', 'error');
        return;
      }
      updateIntegration(connectChannel, {
        status: 'connected',
        accountName: data.accountName || pageOrPhoneId,
        pageOrPhoneId,
        webhookVerified: true,
        lastCheckedAt: new Date().toISOString(),
        lastError: undefined,
      });
      setConnectChannel(null);
      setAccessToken('');
      setPageOrPhoneId('');
      onToast(
        language === 'ar'
          ? `تم التحقق من ربط قناة ${t.channels[connectChannel]} بنجاح.`
          : `${t.channels[connectChannel]} verified and connected.`,
        'success'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async (channel: ChannelType) => {
    setBusy(channel);
    try {
      const res = await fetch(`/api/integrations/${channel}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId: workspace.business.id }),
      });
      const data = await res.json();
      updateIntegration(channel, {
        lastCheckedAt: new Date().toISOString(),
        lastError: data.ok ? undefined : data.error,
      });
      onToast(data.ok ? 'Channel connection healthy.' : data.error || 'Test failed.', data.ok ? 'success' : 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async (channel: ChannelType) => {
    await fetch(`/api/integrations/${channel}/disconnect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessId: workspace.business.id }),
    });
    updateIntegration(channel, {
      status: 'disconnected',
      accountName: '',
      webhookVerified: false,
      lastError: undefined,
    });
    onToast(language === 'ar' ? 'تم فصل القناة.' : 'Channel disconnected.', 'info');
  };

  const webhookBase = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[23px] md:text-[28px] font-bold text-[#172033] dark:text-[#F8FAFC]">
            {t.nav.integrations}
          </h1>
          <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
            {language === 'ar'
              ? 'ربط رسمي وآمن عبر Meta Graph API — لا نطلب كلمة مرور حساباتك الاجتماعية أبداً'
              : 'Official Meta API integrations — we never ask for your social media passwords'}
          </p>
        </div>
        <Button size="sm" variant="outline" icon={<HelpCircle className="w-4 h-4" />} onClick={() => onStartTour('integrations')}>
          {t.common.showMeHow}
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {workspace.integrations.map((intg) => (
          <Card key={intg.channel} padding="lg" className="space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-xs text-[#667085] dark:text-[#A8B3C7]">
                  Meta Official API
                </div>
                <h2 className="text-base font-bold mt-0.5">{t.channels[intg.channel]}</h2>
              </div>
              <StatusLabel
                label={
                  intg.status === 'connected'
                    ? t.statuses.connected
                    : intg.status === 'demo'
                    ? t.common.demoTag
                    : intg.status === 'error'
                    ? t.statuses.error
                    : t.statuses.not_configured
                }
                tone={
                  intg.status === 'connected'
                    ? 'success'
                    : intg.status === 'demo'
                    ? 'warning'
                    : intg.status === 'error'
                    ? 'danger'
                    : 'neutral'
                }
              />
            </div>

            <div className="text-xs space-y-1 text-[#667085] dark:text-[#A8B3C7]">
              <div>
                <strong>{language === 'ar' ? 'الحساب:' : 'Account:'}</strong>{' '}
                {intg.accountName || '—'}
              </div>
              <div>
                <strong>Webhook URL:</strong>{' '}
                <code className="font-mono-num text-[11px] break-all">
                  {webhookBase}/api/webhooks/{intg.channel}
                </code>
              </div>
              {intg.lastError && (
                <div className="text-[#E5484D] pt-1">{intg.lastError}</div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#263247]">
              <Button
                size="sm"
                variant="primary"
                icon={<Link2 className="w-3.5 h-3.5" />}
                onClick={() => setConnectChannel(intg.channel)}
              >
                {intg.status === 'connected'
                  ? language === 'ar'
                    ? 'إعادة الربط'
                    : 'Reconnect'
                  : language === 'ar'
                  ? 'إعداد الربط الرسمي'
                  : 'Connect Official API'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                loading={busy === intg.channel}
                icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                onClick={() => handleTest(intg.channel)}
              >
                {t.common.testConnection}
              </Button>
              {intg.status !== 'disconnected' && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Unlink className="w-3.5 h-3.5" />}
                  onClick={() => handleDisconnect(intg.channel)}
                >
                  {language === 'ar' ? 'فصل' : 'Disconnect'}
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>

      <Card padding="lg" className="space-y-2 text-xs text-[#667085] dark:text-[#A8B3C7]">
        <div className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
          <Shield className="w-4 h-4 text-[#16A36A]" />
          <span>
            {language === 'ar'
              ? 'متطلبات ربط القنوات الرسمية (Meta Developers)'
              : 'Official Meta Webhook & Security Requirements'}
          </span>
        </div>
        <p>
          {language === 'ar'
            ? 'يتحقق الخادم من توقيع X-Hub-Signature-256 لكل Webhook وارد، ويمنع معالجة الرسائل المكررة عبر مفتاح عدم التكرار (Idempotency).'
            : 'The server verifies X-Hub-Signature-256 on every incoming webhook and prevents duplicate order/message processing via idempotency keys.'}
        </p>
      </Card>

      <Modal
        open={Boolean(connectChannel)}
        onClose={() => setConnectChannel(null)}
        title={
          connectChannel
            ? `${language === 'ar' ? 'ربط قناة' : 'Connect'} ${t.channels[connectChannel]}`
            : ''
        }
      >
        {connectChannel && (
          <form onSubmit={handleConnectSubmit} className="space-y-3.5">
            <p className="text-xs text-[#667085] dark:text-[#A8B3C7]">
              {language === 'ar'
                ? 'أدخل رمز الوصول الرسمي (Access Token) ومعرف الصفحة أو رقم WhatsApp Cloud API. سيتم اختبار الاتصال قبل تفعيل القناة.'
                : 'Provide your official Meta Access Token and Page/Phone Number ID. Connection is verified live before activation.'}
            </p>
            <InputField
              label={
                connectChannel === 'whatsapp'
                  ? 'WhatsApp Phone Number ID'
                  : 'Meta Page / IG Account ID'
              }
              value={pageOrPhoneId}
              onChange={(e) => setPageOrPhoneId(e.target.value)}
              required
            />
            <InputField
              label="Meta System User Access Token"
              type="password"
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              required
            />
            <InputField
              label="Meta App Secret (Optional for Webhook HMAC)"
              type="password"
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setConnectChannel(null)}>
                {t.common.cancel}
              </Button>
              <Button type="submit" variant="primary" loading={Boolean(busy)}>
                {language === 'ar' ? 'تحقق وربط' : 'Verify & Connect'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
