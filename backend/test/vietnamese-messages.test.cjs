const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

const root = path.join(__dirname, '..', 'src');
const vietnamese = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/iu;

test('Các thông điệp lỗi trong mã nguồn backend có dấu tiếng Việt', () => {
  const failures = [];
  for (const file of fs.readdirSync(root, { recursive: true }).filter(file => file.endsWith('.ts'))) {
    const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
    function check(expression) {
      if (ts.isConditionalExpression(expression)) {
        check(expression.whenTrue);
        check(expression.whenFalse);
      } else if (ts.isParenthesizedExpression(expression)) {
        check(expression.expression);
      } else if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        check(expression.left);
        check(expression.right);
      } else if (ts.isStringLiteralLike(expression) || ts.isTemplateExpression(expression)) {
        const text = ts.isTemplateExpression(expression)
          ? [expression.head.text, ...expression.templateSpans.map(span => span.literal.text)].join(' ')
          : expression.text;
        if (!vietnamese.test(text)) {
          const { line } = source.getLineAndCharacterOfPosition(expression.getStart(source));
          failures.push(file + ':' + (line + 1) + ' ' + expression.getText(source));
        }
      }
    }
    function visit(node) {
      if ((ts.isNewExpression(node) || ts.isCallExpression(node))
          && /Exception$/.test(node.expression.getText(source)) && node.arguments?.[0]) {
        const [argument] = node.arguments;
        check(argument);
        if (ts.isObjectLiteralExpression(argument)) {
          for (const property of argument.properties) {
            if (ts.isPropertyAssignment(property) && property.name.getText(source).replace(/['"]/g, '') === 'message') {
              check(property.initializer);
            }
          }
        }
      }
      if (ts.isCallExpression(node) && node.expression.getText(source) === 'invalidConnection') {
        // Đối số đầu tiên là mã máy đọc, thông điệp nằm ở đối số thứ hai.
        check(node.arguments[1]);
      }
      if (ts.isPropertyAssignment(node) && node.name.getText(source).replace(/['"]/g, '') === 'safeMessage') {
        check(node.initializer);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});
