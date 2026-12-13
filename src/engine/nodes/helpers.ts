// Yardımcı düğümler: Code, HTTP Request, Respond to Webhook, Execute Workflow.
import { NodeOperationError, type ExecCtx, type NodeImpl } from '../context';
import type { Item } from '../types';
import { isObject, toItems } from './util';

const code: NodeImpl = {
  execute: async (ctx) => {
    const source = String(ctx.param('jsCode', 0, ''));
    const each = ctx.param<string>('mode', 0, 'runOnceForAllItems') === 'runOnceForEachItem';
    const run = async (i: number) => {
      try {
        const r = await ctx.runCode(source, i);
        if (r.logs) ctx.log(r.logs);
        return r.value;
      } catch (e) {
        const err = e as Error & { logs?: string };
        if (err.logs) ctx.log(err.logs);
        throw new NodeOperationError(err.message, each ? `[item ${i}]` : undefined, each ? i : undefined);
      }
    };
    if (!each) return [toItems(await run(0), 'all')];
    const out: Item[] = [];
    const items = ctx.inputItems();
    for (let i = 0; i < items.length; i++) {
      try {
        const v = await run(i);
        out.push(...toItems(v, 'each').map((it) => ({ ...it, pairedItem: { item: i } })));
      } catch (e) { if (!ctx.continueOnFail()) throw e; out.push({ json: { error: (e as Error).message }, pairedItem: { item: i } }); }
    }
    return [out];
  },
};

const HTTP_MESSAGES: Record<number, string> = {
  400: 'Bad request - please check your parameters', 401: 'Authorization failed - please check your credentials', 403: 'Forbidden - perhaps check your credentials?',
  404: 'The resource you are requesting could not be found', 405: 'Method not allowed - please check you are using the right HTTP method',
  429: 'The service is receiving too many requests from you', 500: 'The service was not able to process your request',
  502: 'Bad gateway - the service failed to handle your request', 503: 'Service unavailable - try again later or consider setting this node to retry automatically (in the node settings)',
};

type Pair = { name: string; value: unknown };
const pairs = (ctx: ExecCtx, path: string, i: number): Pair[] => ctx.param<{ parameters?: Pair[] }>(path, i, {}).parameters?.filter((p) => p.name) ?? [];
const parseJsonParam = (v: unknown, what: string, i: number): Record<string, unknown> => {
  if (isObject(v)) return v;
  try { const o = JSON.parse(String(v)); if (isObject(o)) return o; } catch { /* aşağıda hata */ }
  throw new NodeOperationError(`${what} must be a valid JSON object`, 'Check the JSON syntax.', i);
};

const httpRequest: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems().length ? ctx.inputItems() : [{ json: {} }];
    const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const method = ctx.param<string>('method', i, 'GET').toUpperCase();
        let url = String(ctx.param('url', i, '')).trim();
        if (!url) throw new NodeOperationError('Invalid URL', 'The URL field is empty.', i);
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
        const qs: Record<string, unknown> = {};
        if (ctx.param<boolean>('sendQuery', i, false)) {
          if (ctx.param<string>('specifyQuery', i, 'keypair') === 'json') Object.assign(qs, parseJsonParam(ctx.param('jsonQuery', i), 'Query JSON', i));
          else pairs(ctx, 'queryParameters', i).forEach((p) => { qs[p.name] = p.value; });
        }
        const headers: Record<string, string> = {};
        if (ctx.param<boolean>('sendHeaders', i, false)) {
          if (ctx.param<string>('specifyHeaders', i, 'keypair') === 'json') for (const [k, v] of Object.entries(parseJsonParam(ctx.param('jsonHeaders', i), 'Headers JSON', i))) headers[k.toLowerCase()] = String(v);
          else pairs(ctx, 'headerParameters', i).forEach((p) => { headers[p.name.toLowerCase()] = String(p.value); });
        }
        let body: unknown;
        if (ctx.param<boolean>('sendBody', i, false)) {
          const ct = ctx.param<string>('contentType', i, 'json');
          const keypair = ctx.param<string>('specifyBody', i, 'keypair') === 'keypair';
          if (ct === 'raw') { body = String(ctx.param('body', i, '')); headers['content-type'] ??= String(ctx.param('rawContentType', i, 'text/plain') || 'text/plain'); }
          else {
            const obj = keypair ? Object.fromEntries(pairs(ctx, 'bodyParameters', i).map((p) => [p.name, p.value])) : parseJsonParam(ctx.param('jsonBody', i), 'JSON body', i);
            if (ct === 'form-urlencoded') { body = new URLSearchParams(Object.entries(obj).map(([k, v]) => [k, String(v)])); headers['content-type'] ??= 'application/x-www-form-urlencoded'; }
            else { body = JSON.stringify(obj); headers['content-type'] ??= 'application/json'; }
          }
        }
        if (ctx.param<string>('authentication', i, 'none') === 'genericCredentialType') {
          const kind = ctx.param<string>('genericAuthType', i, 'httpHeaderAuth');
          const c = await ctx.getCredential(kind);
          if (kind === 'httpHeaderAuth') headers[c.name.toLowerCase()] = c.value;
          else if (kind === 'httpBasicAuth') headers.authorization = 'Basic ' + Buffer.from(`${c.user}:${c.password}`).toString('base64');
          else if (kind === 'httpBearerAuth') headers.authorization = `Bearer ${c.token}`;
          else if (kind === 'httpQueryAuth') qs[c.name] = c.value;
          else throw new NodeOperationError(`Unsupported credential type '${kind}'`, undefined, i);
        }
        const timeout = Number(ctx.param('options.timeout', i, 0)) || undefined;
        const res = await ctx.httpRequest({ method, url, qs, headers, body, timeoutMs: timeout, ignoreTls: ctx.param<boolean>('options.allowUnauthorizedCerts', i, false), followRedirects: ctx.param<boolean>('options.followRedirects', i, true) });

        const neverError = ctx.param<boolean>('options.neverError', i, false);
        const text = res.body.toString('utf8');
        if (!neverError && (res.statusCode < 200 || res.statusCode >= 300)) {
          let desc = text; try { desc = JSON.stringify(JSON.parse(text)); } catch { /* düz metin */ }
          throw new NodeOperationError(HTTP_MESSAGES[res.statusCode] ?? `${res.statusCode} - ${res.statusMessage}`, desc.slice(0, 2000), i);
        }
        const format = ctx.param<string>('options.responseFormat', i, 'autodetect');
        const ctype = res.headers['content-type'] ?? '';
        let data: unknown; let binary: Item['binary'];
        if (format === 'json' || (format === 'autodetect' && /json/i.test(ctype))) {
          try { data = text === '' ? '' : JSON.parse(text); } catch { throw new NodeOperationError('Invalid JSON in response body', text.slice(0, 500), i); }
        } else if (format === 'text' || /^text\/|xml|javascript/i.test(ctype) || !ctype) {
          data = text;
        } else {
          binary = { data: { data: res.body.toString('base64'), mimeType: ctype.split(';')[0], fileSize: `${res.body.length} B` } };
        }
        const wrapKey = String(ctx.param('options.outputPropertyName', i, 'data'));
        const mk = (json: Record<string, unknown>): Item => ({ json, ...(binary ? { binary } : {}), pairedItem: { item: i } });
        if (ctx.param<boolean>('options.fullResponse', i, false)) {
          out.push(mk({ body: data ?? '', headers: res.headers, statusCode: res.statusCode, statusMessage: res.statusMessage }));
        } else if (binary) out.push(mk({}));
        else if (Array.isArray(data)) data.forEach((d) => out.push(mk(isObject(d) ? d : { data: d })));
        else out.push(mk(isObject(data) ? data : { [wrapKey]: data }));
      } catch (e) {
        if (!ctx.continueOnFail()) throw e;
        out.push({ json: { error: (e as Error).message }, pairedItem: { item: i } });
      }
    }
    return [out];
  },
};

const respondToWebhook: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems();
    const respondWith = ctx.param<string>('respondWith', 0, 'firstIncomingItem');
    let body: unknown;
    switch (respondWith) {
      case 'allIncomingItems': body = items.map((it) => it.json); break;
      case 'firstIncomingItem': body = items[0]?.json ?? {}; break;
      case 'json': { const raw = ctx.param<unknown>('responseBody', 0, '{}'); try { body = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw new NodeOperationError('Invalid JSON in ‘Response Body’ field', 'Check the JSON syntax.'); } break; }
      case 'noData': body = ''; break;
      case 'text': body = String(ctx.param('responseBodyText', 0, '')); break;
      default: throw new NodeOperationError(`The 'Respond With' value '${respondWith}' is not supported`);
    }
    const headers: Record<string, string> = {};
    for (const h of ctx.param<{ entries?: Array<{ name: string; value: string }> }>('options.responseHeaders', 0, {}).entries ?? []) if (h.name) headers[h.name] = h.value;
    ctx.setWebhookResponse({ statusCode: Number(ctx.param('options.responseCode', 0, 200)), headers, body });
    return [items];
  },
};

const executeWorkflow: NodeImpl = {
  execute: async (ctx) => {
    const raw = ctx.param<unknown>('workflowId', 0, '');
    const id = String(isObject(raw) ? raw.value ?? '' : raw);
    if (!id) throw new NodeOperationError('Workflow ID is required', 'Enter the ID of the workflow to run.');
    const items = ctx.inputItems();
    if (ctx.param<string>('mode', 0, 'once') === 'each') {
      const out: Item[] = [];
      for (let i = 0; i < items.length; i++) out.push(...(await ctx.executeWorkflow(id, [items[i]])).map((x) => ({ ...x, pairedItem: { item: i } })));
      return [out];
    }
    return [await ctx.executeWorkflow(id, items)];
  },
};

export const helperImpls: Record<string, NodeImpl> = {
  'n8n-nodes-base.code': code,
  'n8n-nodes-base.httpRequest': httpRequest,
  'n8n-nodes-base.respondToWebhook': respondToWebhook,
  'n8n-nodes-base.executeWorkflow': executeWorkflow,
};
