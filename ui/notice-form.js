import { el, input, field, panel, submit, errorBox, details } from './widgets.js';
import { action, request } from './router.js';

// context.id 形如 N-101:material:CT-31:metals:1，末段定位被声明作废的具体报告版本。
export async function render(context) {
  const [batchId, target, lot, code, revisionText] = context.id.split(':');
  const revision = Number(revisionText);
  const [history, catalog] = await Promise.all([
    request('/api/reports?' + new URLSearchParams({ target, lot, code })),
    request('/api/catalog'),
  ]);
  if (!context.current()) return;
  const voidRow = history.find(row => row.revision === revision);
  const rubric = catalog.checks[code];
  if (!voidRow || !rubric || rubric.scope !== target) throw new Error('没有该作废报告版本');

  const latestRevision = history.reduce((max, row) => Math.max(max, row.revision), 0);
  const revisionInput = input('新版报告版本', { type: 'number', min: 1, max: 10000, value: latestRevision + 1 });
  const valueInput = input('新版实测值', { type: 'number', step: 1 / 10 ** rubric.digits, placeholder: '填写供应商新版结果' });
  const documentInput = input('新版报告号', { maxlength: 64, value: voidRow.document });
  const laboratoryInput = input('实验室', { value: voidRow.laboratory, maxlength: 80 });
  const testedInput = input('检测日', { type: 'date', value: '2026-12-09' });
  const reason = el('textarea', { 'aria-label': '作废说明', rows: 3, maxlength: 240,
    placeholder: '例如：供应商来函声明该版本报告作废，并补发新版结果' });
  const note = el('textarea', { 'aria-label': '新版检验说明', rows: 2, maxlength: 240,
    placeholder: '供应商新版报告的备注（可选）' });
  const output = errorBox();

  const send = submit('签发质量通告', output, () => [
    '/api/notices',
    {
      actor: 'wei', reason: reason.value,
      voided: { target, lot, code, revision, document: voidRow.document },
      replacement: {
        code, method: rubric.method, unit: rubric.unit,
        revision: Number(revisionInput.value),
        value: valueInput.value === '' ? null : Number(valueInput.value),
        document: documentInput.value, laboratory: laboratoryInput.value,
        tested: testedInput.value, note: note.value.trim() || '供应商补发新版检测结果',
      },
    },
    result => {
      if (!context.current()) return;
      if (result.outcome === 'existing') {
        output.textContent = '同一作废报告已有通告 ' + result.notice.id + '，未重复产生';
      }
      context.go('notice', result.notice.id);
    },
  ]);

  const range = [rubric.lower === undefined ? '' : '下限 ' + rubric.lower,
    rubric.upper === undefined ? '' : '上限 ' + rubric.upper].filter(Boolean).join(' / ');
  context.root.replaceChildren(
    el('div', { class: 'page-title' }, el('h2', {}, '签发质量通告'),
      action('返回检验', 'inspection', batchId, context),
      action('质量通告台', 'notice', '', context)),
    details('作废报告核对（合成记录）', [
      ['样品', target + ' / ' + lot], ['项目', rubric.title + '（' + code + '）'],
      ['方法 / 单位', rubric.method + ' / ' + rubric.unit], ['演示阈值', range],
      ['作废版本', voidRow.document + ' v' + voidRow.revision + ' · 实测 ' + voidRow.value + ' ' + voidRow.unit],
    ]),
    panel('检验员登记作废与新版结果', el('p', {}, '魏工 · 检验员；通告按作废报告引用唯一去重'),
      field('作废说明', reason),
      field('新版报告号', documentInput), field('实验室', laboratoryInput), field('检测日', testedInput),
      field('新版报告版本', revisionInput), field('新版实测值 · ' + rubric.unit, valueInput),
      field('新版检验说明', note), send, output),
  );
}
