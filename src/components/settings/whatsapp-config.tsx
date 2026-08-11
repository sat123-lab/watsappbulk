'use client';

import { useEffect, useState, useCallback } from 'react';
import { toast } from 'sonner';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Copy,
  RotateCcw,
  Zap,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  WhatsAppEmbeddedSignupButton,
  type EmbeddedSignupBootstrap,
  type EmbeddedSignupSuccessPayload,
} from '@/components/settings/whatsapp-embedded-signup-button';

type ReadinessFlag = 'ready' | 'missing';
type WhatsAppFlag = 'connected' | 'not_connected';

type Readiness = {
  meta_app: ReadinessFlag;
  embedded_signup: ReadinessFlag;
  webhook: ReadinessFlag;
  whatsapp: WhatsAppFlag;
  can_launch_embedded_signup: boolean;
};

type FormBootstrap = {
  connected: boolean;
  status: string;
  connected_at: string | null;
  display_phone_number: string | null;
  onboarding_mode: string | null;
  coexistence_onboarded_at: string | null;
  has_config_row: boolean;
  last_registration_error: string | null;
  readiness?: Readiness;
};

function StatusPill({
  ok,
  okLabel,
  badLabel,
}: {
  ok: boolean;
  okLabel: string;
  badLabel: string;
}) {
  return (
    <span
      className={
        'inline-flex items-center gap-1.5 text-sm font-medium ' +
        (ok ? 'text-emerald-400' : 'text-amber-400')
      }
    >
      {ok ? (
        <CheckCircle2 className="size-3.5 shrink-0" />
      ) : (
        <XCircle className="size-3.5 shrink-0" />
      )}
      {ok ? okLabel : badLabel}
    </span>
  );
}

export function WhatsAppConfig() {
  const { user, accountId, loading: authLoading, profileLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [displayPhone, setDisplayPhone] = useState('');
  const [onboardingMode, setOnboardingMode] = useState<string | null>(null);
  const [coexistenceAt, setCoexistenceAt] = useState<string | null>(null);
  const [hasConfigRow, setHasConfigRow] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/whatsapp/webhook`
      : '';

  const applyBootstrap = useCallback((data: FormBootstrap) => {
    setConnected(Boolean(data.connected));
    setDisplayPhone(data.display_phone_number || '');
    setOnboardingMode(data.onboarding_mode);
    setCoexistenceAt(data.coexistence_onboarded_at);
    setHasConfigRow(Boolean(data.has_config_row));
    if (data.readiness) setReadiness(data.readiness);
  }, []);

  const fetchConfig = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      try {
        const res = await fetch('/api/whatsapp/config/form');
        const data = await res.json();
        if (!res.ok) {
          toast.error(data.error || 'Failed to load WhatsApp status');
          return null;
        }
        applyBootstrap(data as FormBootstrap);
        return data as FormBootstrap;
      } catch (err) {
        console.error('fetchConfig error:', err);
        toast.error('Failed to load WhatsApp status');
        return null;
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [applyBootstrap],
  );

  useEffect(() => {
    if (authLoading || profileLoading) return;
    if (!user || !accountId) {
      setLoading(false);
      return;
    }
    void fetchConfig();
  }, [authLoading, profileLoading, user, accountId, fetchConfig]);

  const handleReadiness = useCallback((bootstrap: EmbeddedSignupBootstrap) => {
    if (bootstrap.readiness) {
      setReadiness(bootstrap.readiness);
    }
    if (bootstrap.display_phone_number) {
      setDisplayPhone(bootstrap.display_phone_number);
    }
    if (bootstrap.readiness?.whatsapp === 'connected') {
      setConnected(true);
    }
  }, []);

  async function handleEmbeddedSignupSuccess(
    payload: EmbeddedSignupSuccessPayload,
  ) {
    setMetaError(null);
    setConnected(Boolean(payload.connected));
    setDisplayPhone(payload.display_phone_number || '');
    setOnboardingMode(payload.onboarding_mode ?? 'coexistence');
    setHasConfigRow(true);
    await fetchConfig({ silent: true });
    if (!payload.connected) {
      void handleVerifyConnection();
    }
  }

  async function handleVerifyConnection() {
    try {
      setTesting(true);
      setMetaError(null);
      const res = await fetch('/api/whatsapp/config', { method: 'GET' });
      const payload = await res.json();

      if (payload.connected) {
        const display = payload.display_phone_number || displayPhone || '';
        setConnected(true);
        setDisplayPhone(display);
        toast.success('WhatsApp Connected');
        await fetchConfig({ silent: true });
      } else {
        setConnected(false);
        const msg =
          payload.message ||
          'Could not verify WhatsApp with Meta. Try connecting again.';
        setMetaError(msg);
        toast.error(msg);
      }
    } catch (err) {
      console.error('Verify connection error:', err);
      toast.error('Connection check failed. Try again.');
    } finally {
      setTesting(false);
    }
  }

  async function handleDisconnect() {
    if (
      !confirm(
        'Disconnect WhatsApp from this CRM? Your WhatsApp Business mobile app will not be deleted. You can connect again later.',
      )
    ) {
      return;
    }

    try {
      setResetting(true);
      setMetaError(null);
      const res = await fetch('/api/whatsapp/config', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Failed to disconnect');
        return;
      }
      toast.success('WhatsApp disconnected from this CRM');
      setConnected(false);
      setDisplayPhone('');
      setOnboardingMode(null);
      setCoexistenceAt(null);
      setHasConfigRow(false);
      await fetchConfig();
    } catch (err) {
      console.error('Disconnect error:', err);
      toast.error('Failed to disconnect');
    } finally {
      setResetting(false);
    }
  }

  function handleCopyWebhookUrl() {
    navigator.clipboard.writeText(webhookUrl);
    toast.success('Webhook URL copied');
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  const canLaunch = Boolean(readiness?.can_launch_embedded_signup);
  const webhookMissing = readiness?.webhook === 'missing';

  return (
    <div className="mx-auto mt-4 max-w-xl space-y-6">
      {/* Connection requirements */}
      <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
        <CardHeader>
          <CardTitle className="text-white">Connection requirements</CardTitle>
          <CardDescription className="text-slate-400">
            Status of this CRM instance and your WhatsApp link. No secrets are
            shown here.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-2">
            <span className="text-sm text-slate-300">Meta App configuration</span>
            <StatusPill
              ok={readiness?.meta_app === 'ready'}
              okLabel="Ready"
              badLabel="Missing"
            />
          </div>
          <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-2">
            <span className="text-sm text-slate-300">Embedded Signup configuration</span>
            <StatusPill
              ok={readiness?.embedded_signup === 'ready'}
              okLabel="Ready"
              badLabel="Missing"
            />
          </div>
          <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-2">
            <span className="text-sm text-slate-300">Webhook</span>
            <StatusPill
              ok={readiness?.webhook === 'ready'}
              okLabel="Ready"
              badLabel="Missing"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-slate-300">WhatsApp connection</span>
            <StatusPill
              ok={connected}
              okLabel="Connected"
              badLabel="Not connected"
            />
          </div>

          {connected && displayPhone && (
            <p className="pt-2 text-sm text-emerald-200/90">
              Connected number: <span className="font-medium">{displayPhone}</span>
            </p>
          )}

          {!canLaunch && (
            <p className="pt-1 text-xs text-amber-400/90">
              This CRM instance is not fully configured for Meta. Contact your
              administrator.
            </p>
          )}

          {webhookMissing && (
            <div className="mt-2 space-y-2 rounded border border-slate-700 bg-slate-950/50 p-3">
              <p className="text-xs text-slate-400">
                Server webhook URL (for Meta App Dashboard). Your administrator
                sets the verify token on the server — you do not need to enter
                it here.
              </p>
              <div className="flex gap-2">
                <Input
                  readOnly
                  value={webhookUrl}
                  className="bg-slate-800 border-slate-700 text-slate-300 font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="shrink-0 border-slate-700"
                  onClick={handleCopyWebhookUrl}
                >
                  <Copy className="size-4" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Connected / Connect */}
      <Card className="bg-slate-900 border-slate-700 ring-0 ring-transparent">
        <CardHeader>
          <CardTitle className="text-white">
            {connected ? 'WhatsApp Connected' : 'Connect WhatsApp'}
          </CardTitle>
          <CardDescription className="text-slate-400">
            {connected
              ? 'Your WhatsApp Business number is linked to this CRM. You can still use the WhatsApp Business mobile app.'
              : 'Connect the WhatsApp Business number already on your phone — without deleting the mobile account.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {connected ? (
            <Alert className="bg-emerald-950/40 border-emerald-600/60">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-400" />
                <AlertTitle className="mb-0 text-emerald-100">
                  WhatsApp Connected
                </AlertTitle>
              </div>
              <AlertDescription className="text-emerald-200/80">
                {displayPhone
                  ? `Messages send and receive through ${displayPhone}.`
                  : 'Your WhatsApp account is connected to this CRM.'}
                {onboardingMode === 'coexistence' && (
                  <>
                    {' '}
                    Keep the WhatsApp Business app open if contacts or chat
                    history are still syncing
                    {coexistenceAt
                      ? ` (started ${new Date(coexistenceAt).toLocaleString()})`
                      : ''}
                    .
                  </>
                )}
              </AlertDescription>
            </Alert>
          ) : (
            <Alert className="bg-slate-950 border-slate-700">
              <AlertTitle className="text-white">Not connected</AlertTitle>
              <AlertDescription className="text-slate-400 text-sm">
                Click below to sign in with Meta and select your existing
                WhatsApp Business account. You will not be asked for technical
                IDs or tokens.
              </AlertDescription>
            </Alert>
          )}

          {metaError && (
            <Alert className="bg-red-950/40 border-red-700/50">
              <div className="flex items-start gap-2">
                <AlertTriangle className="size-4 text-red-400 mt-0.5 shrink-0" />
                <div>
                  <AlertTitle className="text-red-200 mb-1">
                    Meta could not complete connection
                  </AlertTitle>
                  <AlertDescription className="text-red-100/80 text-sm whitespace-pre-wrap">
                    {metaError}
                  </AlertDescription>
                  <p className="mt-2 text-xs text-red-200/70">
                    Do not delete or disconnect your WhatsApp Business mobile
                    account. Fix the issue in Meta and try Connect again.
                  </p>
                </div>
              </div>
            </Alert>
          )}

          <div className="flex flex-wrap gap-2">
            {!connected && (
              <WhatsAppEmbeddedSignupButton
                canLaunch={canLaunch}
                disabledReason={
                  canLaunch
                    ? null
                    : 'This CRM instance is not fully configured for Meta. Contact your administrator.'
                }
                onSuccess={handleEmbeddedSignupSuccess}
                onError={setMetaError}
                onReadiness={handleReadiness}
              />
            )}

            {connected && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleVerifyConnection}
                  disabled={testing}
                  className="border-slate-700 text-slate-200 hover:bg-slate-800"
                >
                  {testing ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Zap className="size-4" />
                  )}
                  Verify connection
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleDisconnect}
                  disabled={resetting}
                  className="border-slate-700 text-slate-200 hover:bg-slate-800"
                >
                  {resetting ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <RotateCcw className="size-4" />
                  )}
                  Disconnect
                </Button>
              </>
            )}

            {!connected && hasConfigRow && (
              <Button
                type="button"
                variant="outline"
                onClick={handleDisconnect}
                disabled={resetting}
                className="border-slate-700 text-slate-400 hover:bg-slate-800"
              >
                {resetting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <RotateCcw className="size-4" />
                )}
                Clear saved connection
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
