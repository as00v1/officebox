import type { AppModule } from '../shell/contracts';
import { dockerModule } from './docker';
import { networkModule } from './network';
import { overviewModule } from './overview';

/** 模块注册表：迁移一个功能就加一个 AppModule 并登记到这里 */
export const modules: readonly AppModule[] = [overviewModule, networkModule, dockerModule];
