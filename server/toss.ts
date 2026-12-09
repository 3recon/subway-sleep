import { readFileSync } from 'node:fs';
import { Agent, request } from 'node:https';

export interface Messenger {
  mode: 'on' | 'dry-run' | 'off';
  /** 알림 동의 화면에 쓰는 발송 코드 */
  templateCode: string;
  /** 일회용 인증 코드를 사용자 식별키로 바꾼다. 클라이언트가 보낸 식별키는 믿지 않는다. */
  exchange(code: string): Promise<string>;
  push(anonKey: string, station: string): Promise<void>;
}

interface TossOptions { cert: string | Buffer; key: string | Buffer; templateCode: string; deploymentId?: string; base?: string; ca?: string | Buffer }

export function createToss({ cert, key, templateCode, deploymentId, base = 'https://apps-in-toss-api.toss.im', ca }: TossOptions): Messenger {
  const agent = new Agent({ cert, key, ca, keepAlive: true });

  function call(path: string, body: unknown, headers: Record<string, string> = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      const req = request(`${base}/api-partner/v1/apps-in-toss${path}`, {
        method: 'POST', agent, signal: AbortSignal.timeout(8000), headers: { 'Content-Type': 'application/json', ...headers },
      }, (res) => {
        let text = '';
        res.setEncoding('utf8').on('data', (d) => { text += d; }).on('error', reject).on('end', () => {
          try {
            const json = JSON.parse(text);
            // 비즈니스 오류도 HTTP 200으로 오므로 resultType을 봐야 한다.
            if (json.resultType === 'SUCCESS') resolve(json.success);
            else reject(new Error(`토스 API 오류 ${json.error?.errorCode ?? res.statusCode}: ${json.error?.reason ?? ''}`));
          } catch {
            reject(new Error(`토스 API 응답을 읽지 못했어요 (${res.statusCode})`));
          }
        });
      });
      req.on('error', reject);
      req.end(JSON.stringify(body));
    });
  }

  return {
    mode: 'on',
    templateCode,
    exchange: async (code) => {
      const { anonKey } = await call('/users/anon-key/exchange', { code });
      if (!anonKey) throw new Error('사용자 식별키가 비어 있어요');
      return anonKey;
    },
    push: async (anonKey, station) => {
      const body = { templateSetCode: templateCode, context: { station } };
      const result = deploymentId
        ? await call('/messenger/send-test-message', { ...body, deploymentId }, { 'x-anon-key': anonKey })
        : await call('/messenger/send-message', body, { 'x-anon-key': anonKey });
      if (!result?.sentPushCount) throw new Error('푸시가 발송되지 않았어요 (사용자가 알림을 껐을 수 있어요)');
    },
  };
}

const off = (): never => { throw new Error('푸시가 설정되지 않았어요'); };

export function messengerFromEnv(env: NodeJS.ProcessEnv = process.env): Messenger {
  if (env.PUSH_DRY_RUN === '1') {
    let n = 0;
    return {
      mode: 'dry-run', templateCode: '',
      exchange: async () => `dry-run-${++n}`,
      push: async (_, station) => console.log(`[푸시 시험] 하차 알림 | 곧 ${station}역이에요. 내릴 준비를 해 주세요.`),
    };
  }
  const { TOSS_CERT_PATH: cert, TOSS_KEY_PATH: key, TOSS_TEMPLATE_CODE: templateCode } = env;
  if (!cert || !key || !templateCode) return { mode: 'off', templateCode: '', exchange: async () => off(), push: async () => off() };
  return createToss({ cert: readFileSync(cert), key: readFileSync(key), templateCode, deploymentId: env.TOSS_TEST_DEPLOYMENT_ID || undefined });
}
