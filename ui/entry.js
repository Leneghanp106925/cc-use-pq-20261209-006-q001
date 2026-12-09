import { mount } from './router.js';
mount({
  inspection: () => import('./inspection.js'),
  report: () => import('./report-form.js'),
  stock: () => import('./stock.js'),
  trace: () => import('./trace.js'),
  register: () => import('./register.js'),
  notice: () => import('./notice.js'),
  'notice-form': () => import('./notice-form.js'),
});
