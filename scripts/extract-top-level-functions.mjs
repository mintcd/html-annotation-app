import fs from 'node:fs';
import ts from 'typescript';

const file = process.argv[2];
const target = process.argv[3];

if (!file) {
  console.error('Usage: node list-top-level.mjs <file> [functionName]');
  process.exit(1);
}

const code = fs.readFileSync(file, 'utf8');
const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

const range = (node) => {
  const start = lineOf(node.getStart(sf));
  const end = lineOf(node.getEnd());
  return `${String(start).padStart(4)}-${String(end).padEnd(4)} (${String(end - start + 1).padStart(4)}L)`;
};

function printStatements(stmts) {
  for (const stmt of stmts) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      console.log(`${range(stmt)}  func    ${stmt.name.text}`);
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      console.log(`${range(stmt)}  class   ${stmt.name.text}`);
    } else if (ts.isVariableStatement(stmt)) {
      const names = stmt.declarationList.declarations
        .map((d) => {
          const initKind = d.initializer ? ts.SyntaxKind[d.initializer.kind] : 'none';
          return `${d.name.getText(sf)} [${initKind}]`;
        })
        .join(', ');
      console.log(`${range(stmt)}  var     ${names}`);
    } else if (
      ts.isReturnStatement(stmt) &&
      stmt.expression &&
      ts.isObjectLiteralExpression(stmt.expression)
    ) {
      console.log(`${range(stmt)}  return  { ... }`);
      for (const prop of stmt.expression.properties) {
        const propName = prop.name ? prop.name.getText(sf) : ts.SyntaxKind[prop.kind];
        console.log(`  ${range(prop)}  prop    ${propName} [${ts.SyntaxKind[prop.kind]}]`);
      }
    } else {
      const kind = ts.SyntaxKind[stmt.kind].slice(0, 7).padEnd(7);
      const preview = stmt.getText(sf).split('\n')[0].slice(0, 60);
      console.log(`${range(stmt)}  ${kind} ${preview}`);
    }
  }
}

if (!target) {
  printStatements(sf.statements);
} else {
  const wrapper = sf.statements.find(
    (s) => ts.isFunctionDeclaration(s) && s.name?.text === target && s.body,
  );

  if (!wrapper) {
    console.error(`Function "${target}" not found at top level.`);
    process.exit(1);
  }

  printStatements(wrapper.body.statements);
}
