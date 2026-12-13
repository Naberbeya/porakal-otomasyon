import type { NodeImpl } from '../context';
import { aiImpls } from './ai';
import { gmailImpls } from './gmail';
import { googleImpls } from './google';
import { appImpls } from './apps';
import { dataImpls } from './data';
import { fileImpls } from './files';
import { flowImpls } from './flow';
import { helperImpls } from './helpers';
import { learningImpls } from './learning';
import { subscriptionImpls } from './subscriptions';

/** Tür adı → uygulama. Sticky Note yürütülmez (tuvalde yer alır, çalıştırıcı onu atlar). */
export const NODE_IMPLS: Record<string, NodeImpl> = { ...flowImpls, ...dataImpls, ...helperImpls, ...fileImpls, ...aiImpls, ...appImpls, ...gmailImpls, ...googleImpls, ...learningImpls, ...subscriptionImpls };
