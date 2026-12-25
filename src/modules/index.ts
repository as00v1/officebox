import type { AppModule } from '../shell/contracts';
import { dockerModule } from './docker';
import { formatModule } from './format';
import { hostsModule } from './hosts';
import { networkModule } from './network';
import { overviewModule } from './overview';
import { qrModule } from './qr';
import { regexModule } from './regex';
import { sm4Module } from './sm4';

/** 模块注册表：迁移一个功能就加一个 AppModule 并登记到这里 */
export const modules: readonly AppModule[] = [
  overviewModule,
  networkModule,
  dockerModule,
  hostsModule,
  formatModule,
  regexModule,
  qrModule,
  sm4Module,
];
