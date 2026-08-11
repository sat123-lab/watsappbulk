'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  COEXISTENCE_FEATURE_TYPE,
  EMBEDDED_SIGNUP_VERSION,
} from '@/lib/whatsapp/embedded-signup';

declare global {
  interface Window {
    FB?: {
      init: (opts: {
        appId: string;
        cookie?: boolean;
        xfbml?: boolean;
        version: string;
      }) => void;
      login: (
        callback: (response: FacebookLoginResponse) => void,
        options: Record<string, unknown>,
      ) => void;
    };
    fbAsyncInit?: () => void;
  }
}

type FacebookLoginResponse = {
  authResponse?: { code?: string };
  status?: string;
  error?: {
    message?: string;
    code?: number;
    type?: string;
    error_subcode?: number;
    fbtrace_id?: string;
  };
};

type EmbeddedSignupLoginExtras = {
  setup: Record<string, never>;
  featureType?: typeof COEXISTENCE_FEATURE_TYPE;
};

function buildEmbeddedSignupLoginExtras(): EmbeddedSignupLoginExtras {
  // v4 Facebook Login for Business configs reject v2/v3 sessionInfoVersion.
  // Coexistence uses featureType only; session events are always returned on v4.
  return {
    setup: {},
    featureType: COEXISTENCE_FEATURE_TYPE,
  };
}

/** Safe browser diagnostics — never log tokens or secrets. */
function logEmbeddedSignupDiagnostics(args: {
  phase: 'pre-login' | 'post-login' | 'post-message';
  appId: string | null;
  configId: string | null;
  graphVersion: string;
  loginOptions?: Record<string, unknown>;
  response?: FacebookLoginResponse;
  messageEvent?: {
    event?: string;
    type?: string;
    version?: number;
    data?: Record<string, unknown>;
  };
}) {
  const extras = args.loginOptions?.extras as EmbeddedSignupLoginExtras | undefined;
  const payload: Record<string, unknown> = {
    phase: args.phase,
    embedded_signup_version: EMBEDDED_SIGNUP_VERSION,
    app_id: args.appId,
    config_id: args.configId,
    graph_sdk_version: args.graphVersion,
    featureType: extras?.featureType ?? COEXISTENCE_FEATURE_TYPE,
    sessionInfoVersion: null,
    response_type: args.loginOptions?.response_type ?? null,
    override_default_response_type:
      args.loginOptions?.override_default_response_type ?? null,
  };

  if (args.response) {
    payload.status = args.response.status ?? null;
    payload.has_auth_response = Boolean(args.response.authResponse);
    payload.has_code = Boolean(args.response.authResponse?.code);
    if (args.response.error) {
      payload.error = {
        message: args.response.error.message ?? null,
        code: args.response.error.code ?? null,
        type: args.response.error.type ?? null,
        error_subcode: args.response.error.error_subcode ?? null,
        fbtrace_id: args.response.error.fbtrace_id ?? null,
      };
    }
  }

  if (args.messageEvent) {
    payload.message_event = {
      event: args.messageEvent.event ?? null,
      type: args.messageEvent.type ?? null,
      version: args.messageEvent.version ?? null,
      data_keys: args.messageEvent.data
        ? Object.keys(args.messageEvent.data)
        : [],
      error_message:
        typeof args.messageEvent.data?.error_message === 'string'
          ? args.messageEvent.data.error_message
          : typeof args.messageEvent.data?.message === 'string'
            ? args.messageEvent.data.message
            : null,
    };
  }

  console.info('[embedded-signup] diagnostic', payload);
}

export type EmbeddedSignupBootstrap = {
  configured: boolean;
  appId: string | null;
  configId: string | null;
  graphVersion: string;
  embeddedSignupVersion?: string;
  featureType: string;
  readiness?: {
    meta_app: 'ready' | 'missing';
    embedded_signup: 'ready' | 'missing';
    webhook: 'ready' | 'missing';
    whatsapp: 'connected' | 'not_connected';
    can_launch_embedded_signup: boolean;
  };
  display_phone_number?: string | null;
  operator_hint?: string | null;
  error?: string;
};

type SessionPayload = {
  phone_number_id?: string;
  waba_id?: string;
  business_id?: string;
};

export type EmbeddedSignupSuccessPayload = {
  connected: boolean;
  display_phone_number?: string | null;
  message?: string;
  onboarding_mode?: string;
};

type Props = {
  /** When false, button is disabled (Meta App / Embedded Signup not Ready). */
  canLaunch?: boolean;
  disabledReason?: string | null;
  onSuccess: (payload: EmbeddedSignupSuccessPayload) => void;
  onError?: (message: string) => void;
  onReadiness?: (bootstrap: EmbeddedSignupBootstrap) => void;
};

const FINISH_EVENTS = new Set([
  'FINISH',
  'FINISH_ONLY_WABA',
  'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
]);

function loadFacebookSdk(appId: string, graphVersion: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('Facebook SDK requires a browser'));
      return;
    }

    const version = graphVersion.startsWith('v')
      ? graphVersion
      : `v${graphVersion}`;

    const init = () => {
      try {
        window.FB?.init({
          appId,
          cookie: true,
          xfbml: false,
          version,
        });
        resolve();
      } catch (err) {
        reject(err);
      }
    };

    if (window.FB) {
      init();
      return;
    }

    window.fbAsyncInit = init;

    if (document.getElementById('facebook-jssdk')) {
      return;
    }

    const script = document.createElement('script');
    script.id = 'facebook-jssdk';
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.onerror = () => reject(new Error('Failed to load Facebook SDK'));
    document.body.appendChild(script);
  });
}

/**
 * Official Meta Embedded Signup with WhatsApp Business App Coexistence.
 * Primary end-user CTA: Connect WhatsApp with Meta.
 */
export function WhatsAppEmbeddedSignupButton({
  canLaunch = true,
  disabledReason,
  onSuccess,
  onError,
  onReadiness,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [bootstrap, setBootstrap] = useState<EmbeddedSignupBootstrap | null>(
    null,
  );

  const sessionRef = useRef<SessionPayload>({});
  const finishEventRef = useRef<string>('');

  const refreshBootstrap = useCallback(async () => {
    const res = await fetch('/api/whatsapp/embedded-signup/config');
    const data = (await res.json()) as EmbeddedSignupBootstrap & {
      error?: string;
    };
    if (!res.ok && res.status === 401) {
      throw new Error('Unauthorized');
    }
    setBootstrap(data);
    onReadiness?.(data);
    return data;
  }, [onReadiness]);

  useEffect(() => {
    let cancelled = false;
    ;(async () => {
      try {
        const data = await refreshBootstrap();
        if (cancelled) return;
        setBootstrap(data);
      } catch {
        if (!cancelled) {
          onError?.('Could not load WhatsApp connection settings.');
        }
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshBootstrap, onError]);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (!event.origin.endsWith('facebook.com')) return;
      try {
        const data =
          typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!data || data.type !== 'WA_EMBEDDED_SIGNUP') return;

        if (data.event && FINISH_EVENTS.has(data.event)) {
          finishEventRef.current = data.event;
          const payload = (data.data || {}) as SessionPayload;
          sessionRef.current = {
            ...sessionRef.current,
            ...payload,
          };
        } else if (data.event === 'CANCEL') {
          logEmbeddedSignupDiagnostics({
            phase: 'post-message',
            appId: bootstrap?.appId ?? null,
            configId: bootstrap?.configId ?? null,
            graphVersion: bootstrap?.graphVersion ?? 'v25.0',
            messageEvent: {
              event: data.event,
              type: data.type,
              version: data.version,
            },
          });
          toast.message('WhatsApp connection cancelled');
        } else if (data.event === 'error' || data.event === 'ERROR') {
          logEmbeddedSignupDiagnostics({
            phase: 'post-message',
            appId: bootstrap?.appId ?? null,
            configId: bootstrap?.configId ?? null,
            graphVersion: bootstrap?.graphVersion ?? 'v25.0',
            messageEvent: {
              event: data.event,
              type: data.type,
              version: data.version,
              data: (data.data || {}) as Record<string, unknown>,
            },
          });
          const msg =
            (data.data && (data.data.error_message || data.data.message)) ||
            'Meta could not complete WhatsApp onboarding for this number.';
          onError?.(String(msg));
          toast.error(String(msg), { duration: 10000 });
        } else if (data.data) {
          sessionRef.current = {
            ...sessionRef.current,
            ...(data.data as SessionPayload),
          };
        }
      } catch {
        /* ignore non-JSON */
      }
    }

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onError, bootstrap?.appId, bootstrap?.configId, bootstrap?.graphVersion]);

  const completeOnboarding = useCallback(
    async (code: string) => {
      const session = sessionRef.current;
      const res = await fetch('/api/whatsapp/embedded-signup/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          phone_number_id: session.phone_number_id || '',
          waba_id: session.waba_id || '',
          business_id: session.business_id || '',
          event:
            finishEventRef.current ||
            'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
          coexistence: true,
          feature_type: 'whatsapp_business_app_onboarding',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const message =
          data.error ||
          'Meta could not connect this WhatsApp Business number. Do not delete your WhatsApp Business app account — fix the Meta issue and try again.';
        throw new Error(message);
      }
      onSuccess({
        connected: Boolean(data.connected),
        display_phone_number: data.display_phone_number ?? null,
        message: data.message,
        onboarding_mode: data.onboarding_mode,
      });
      toast.success(data.message || 'WhatsApp Connected');
      void refreshBootstrap();
    },
    [onSuccess, refreshBootstrap],
  );

  async function handleConnect() {
    if (!canLaunch || !bootstrap?.appId || !bootstrap?.configId) {
      const msg =
        disabledReason ||
        bootstrap?.operator_hint ||
        'This CRM instance is not fully configured for Meta. Contact your administrator.';
      onError?.(msg);
      toast.error(msg);
      return;
    }

    try {
      setLoading(true);
      sessionRef.current = {};
      finishEventRef.current = '';

      await loadFacebookSdk(bootstrap.appId, bootstrap.graphVersion);

      if (!window.FB) {
        throw new Error('Facebook SDK failed to initialize');
      }

      const loginExtras = buildEmbeddedSignupLoginExtras();
      const loginOptions = {
        config_id: bootstrap.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: loginExtras,
      };

      logEmbeddedSignupDiagnostics({
        phase: 'pre-login',
        appId: bootstrap.appId,
        configId: bootstrap.configId,
        graphVersion: bootstrap.graphVersion,
        loginOptions,
      });

      await new Promise<void>((resolve, reject) => {
        window.FB!.login(
          (response) => {
            logEmbeddedSignupDiagnostics({
              phase: 'post-login',
              appId: bootstrap.appId,
              configId: bootstrap.configId,
              graphVersion: bootstrap.graphVersion,
              loginOptions,
              response,
            });

            const code = response.authResponse?.code;
            if (!code) {
              if (response.status === 'not_authorized') {
                toast.message('WhatsApp connection was not authorized.');
              } else if (response.error?.message) {
                onError?.(response.error.message);
                toast.error(response.error.message, { duration: 10000 });
              }
              resolve();
              return;
            }
            completeOnboarding(code)
              .then(() => resolve())
              .catch(reject);
          },
          loginOptions,
        );
      });
    } catch (err) {
      console.error('[embedded-signup]', err);
      const message =
        err instanceof Error ? err.message : 'WhatsApp connection failed';
      onError?.(message);
      toast.error(message, { duration: 10000 });
    } finally {
      setLoading(false);
    }
  }

  const disabled =
    loading || bootstrapping || !canLaunch || !bootstrap?.appId || !bootstrap?.configId;

  return (
    <Button
      type="button"
      onClick={handleConnect}
      disabled={disabled}
      className="w-full sm:w-auto bg-[#1877F2] hover:bg-[#166fe5] text-white"
    >
      {loading || bootstrapping ? (
        <>
          <Loader2 className="size-4 animate-spin" />
          {loading ? 'Connecting…' : 'Loading…'}
        </>
      ) : (
        <>
          <Link2 className="size-4" />
          Connect WhatsApp with Meta
        </>
      )}
    </Button>
  );
}
