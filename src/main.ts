import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import { bootstrap } from './shell/bootstrap';

const root = document.getElementById('app');
if (!root) {
  throw new Error('缺少 #app 挂载节点');
}

void bootstrap(root);
