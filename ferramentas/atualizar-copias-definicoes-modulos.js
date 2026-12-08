#!/usr/bin/env node
// Atualiza as cópias de `definicoes-modulos.json` mantidas pelo delegua-lsp
// (`fontes/definicoes-modulos/copias/<realização>.ts`), usadas quando o projeto não tem o
// pacote da realização instalado. O delegua-lsp não depende de `delegua-llvm` nem de
// `delegua-node`: as cópias são atualizadas quando essas realizações publicam novas definições.
//
// Uso: node ferramentas/atualizar-copias-definicoes-modulos.js <definicoes-modulos.json> [...]
//   ex.: node ferramentas/atualizar-copias-definicoes-modulos.js \
//          ../delegua-llvm/definicoes-modulos.json ../delegua-node/definicoes-modulos.json
const fs = require('fs');
const path = require('path');

const arquivos = process.argv.slice(2);
if (!arquivos.length) {
    console.error('Informe um ou mais arquivos definicoes-modulos.json.');
    process.exit(1);
}

const destino = path.resolve(__dirname, '..', 'fontes', 'definicoes-modulos', 'copias');
for (const arquivo of arquivos) {
    const definicoes = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    const realizacao = definicoes.realizacao;
    if (definicoes.versaoFormato !== 1 || typeof realizacao !== 'string' || !/^[a-z]+$/.test(realizacao)) {
        console.error(`${arquivo}: formato não reconhecido.`);
        process.exit(1);
    }
    const nomeConstante = 'definicoesModulos' + realizacao[0].toUpperCase() + realizacao.slice(1);
    const conteudo = [
        `// Cópia de \`definicoes-modulos.json\` da realização \`${realizacao}\`.`,
        '// Gerado por ferramentas/atualizar-copias-definicoes-modulos.js: não edite à mão.',
        "import { DefinicoesModulosInterface } from '../tipos';",
        '',
        `export const ${nomeConstante}: DefinicoesModulosInterface = ${JSON.stringify(definicoes, null, 4)};`,
        '',
    ].join('\n');
    fs.writeFileSync(path.join(destino, `${realizacao}.ts`), conteudo);
    console.log(`copias/${realizacao}.ts atualizado (${Object.keys(definicoes.modulos).length} módulos).`);
}
