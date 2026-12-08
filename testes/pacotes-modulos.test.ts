import * as caminhoPosix from 'path/posix';
import { DiagnosticSeverity } from 'vscode-languageserver-types';

import {
    criarContextoImportacao,
    limparCacheModulos,
    ordenarRealizacoes,
} from '../fontes/analise/avaliador-sintatico-com-importacao';
import { expirarTudo, obterResultado } from '../fontes/analise/cache-analise';
import { executarAnalises } from '../fontes/analisador';
import { AvaliadorSintaticoComImportacao } from '../fontes/analise/avaliador-sintatico-com-importacao';
import { proverItensCompletude } from '../fontes/capacidades/completude';
import { proverDefinicao } from '../fontes/capacidades/definicao';
import { proverDocumentacaoEmCodigo } from '../fontes/capacidades/documentacao-em-codigo';
import { AmbienteLSPInterface } from '../fontes/interfaces/ambiente-lsp-interface';
import { DocumentoLSPInterface } from '../fontes/interfaces/documento-lsp-interface';
import { AnalisadorSemantico } from '@designliquido/delegua/analisador-semantico';
import { Lexador } from '@designliquido/delegua/lexador';

/** Ambiente em memória, com caminhos POSIX. */
function criarAmbiente(arquivos: Record<string, string>): AmbienteLSPInterface {
    return {
        sistemaArquivos: {
            async lerArquivoTexto(caminho: string) {
                return arquivos[caminho];
            },
            async listarDiretorio(caminho: string) {
                const prefixo = caminho.endsWith('/') ? caminho : `${caminho}/`;
                const nomes = new Map<string, boolean>();
                for (const arquivo of Object.keys(arquivos)) {
                    if (!arquivo.startsWith(prefixo)) continue;
                    const [nome, ...resto] = arquivo.slice(prefixo.length).split('/');
                    nomes.set(nome, resto.length > 0 || nomes.get(nome) === true);
                }
                return Array.from(nomes, ([nome, ehDiretorio]) => ({ nome, ehDiretorio }));
            },
        },
        caminhos: {
            juntar: (...partes: string[]) => caminhoPosix.join(...partes),
            dirname: (caminho: string) => caminhoPosix.dirname(caminho),
            resolver: (base: string, relativo: string) => caminhoPosix.resolve(base, relativo),
            normalizar: (caminho: string) => caminhoPosix.normalize(caminho),
        },
    };
}

function criarDocumento(caminho: string, linhas: string[]): DocumentoLSPInterface {
    return {
        uri: `file://${caminho}`,
        nomeArquivo: caminho,
        texto: linhas.join('\n'),
        linhas,
        versao: 1,
        languageId: 'delegua',
    };
}

/** Pacote `formato` instalado para uma realização, com uma função que diz qual é. */
function pacoteFormato(realizacao: string): Record<string, string> {
    const raiz = `/proj/pacotes/${realizacao}/formato`;
    return {
        [`${raiz}/pacoteca.jsonc`]: `{ "nome": "formato", "realizacoes": ["${realizacao}"], "pontoDeEntrada": "formato.delegua" }`,
        [`${raiz}/formato.delegua`]: [
            `funcao realizacao_${realizacao}(): texto {`,
            `    retorna "${realizacao}"`,
            '}',
            '',
            'funcao entreColchetes(t: texto): texto {',
            '    retorna "[" + t + "]"',
            '}',
            '',
            'classe Moldura {',
            '    largura: inteiro',
            '}',
        ].join('\n'),
    };
}

/** Caminho do pacote `formato` que a análise de um arquivo do projeto escolhe. */
async function realizacaoEscolhida(arquivos: Record<string, string>, realizacoesPreferidas?: string[]): Promise<string | undefined> {
    const ambiente = criarAmbiente(arquivos);
    const contexto = criarContextoImportacao(ambiente);
    contexto.realizacoesPreferidas = realizacoesPreferidas;
    const avaliador = new AvaliadorSintaticoComImportacao(contexto, '/proj/principal.delegua');
    const linhas = ['importar tudo como f de "formato"'].map(l => l + '\0');
    await avaliador.analisar(new Lexador().mapear(linhas, 1), 1);
    const caminho = avaliador.obterModulosImportados().f?.caminhoAbsoluto;
    return caminho?.match(/pacotes\/([^/]+)\//)?.[1];
}

const erros = (diagnosticos: any[]) => diagnosticos.filter((d) => d.severity === DiagnosticSeverity.Error);

/** Posição (a partir de 0) dentro da palavra, na linha (a partir de 1). */
function posicao(linhas: string[], linha: number, palavra: string) {
    return { line: linha - 1, character: linhas[linha - 1].indexOf(palavra) + 1 };
}

describe('pacotes e membros de módulos', () => {
    beforeEach(() => {
        expirarTudo();
        limparCacheModulos();
    });

    describe('precedência de realizações', () => {
        const ambasInstaladas = { ...pacoteFormato('node'), ...pacoteFormato('llvm'), ...pacoteFormato('cgd') };

        it('ordena declaradas primeiro, depois llvm, cgd e node', () => {
            expect(ordenarRealizacoes(['node', 'outra', 'cgd', 'llvm'])).toEqual(['llvm', 'cgd', 'node', 'outra']);
            expect(ordenarRealizacoes(['node', 'cgd', 'llvm'], ['node', 'cgd'])).toEqual(['cgd', 'node', 'llvm']);
        });

        it('usa llvm quando o projeto não declara realizações', async () => {
            expect(await realizacaoEscolhida(ambasInstaladas)).toBe('llvm');
        });

        it('usa a primeira pela precedência entre as declaradas pelo projeto', async () => {
            const arquivos = { ...ambasInstaladas, '/proj/pacoteca.jsonc': '{ "realizacoes": ["node", "cgd"] }' };
            expect(await realizacaoEscolhida(arquivos)).toBe('cgd');
        });

        it('usa a realização declarada mesmo que outras tenham precedência', async () => {
            const arquivos = { ...ambasInstaladas, '/proj/pacoteca.jsonc': '{ "realizacoes": ["node"] }' };
            expect(await realizacaoEscolhida(arquivos)).toBe('node');
        });

        it('usa as realizações preferidas do contexto, quando informadas', async () => {
            const arquivos = { ...ambasInstaladas, '/proj/pacoteca.jsonc': '{ "realizacoes": ["llvm"] }' };
            expect(await realizacaoEscolhida(arquivos, ['node'])).toBe('node');
        });
    });

    describe('membros de módulos', () => {
        const linhas = [
            'importar tudo como f de "formato"',              // 1
            '',                                               // 2
            'var m = importar("formato")',                    // 3
            'escreva(f.entreColchetes("a"))',                 // 4
            'escreva(m.entreColchetes("b"))',                 // 5
            'var j = importar("json")',                       // 6
            'm.',                                             // 7
        ];
        let ambiente: AmbienteLSPInterface;
        let documento: DocumentoLSPInterface;
        let diagnosticos: any[];

        beforeEach(async () => {
            ambiente = criarAmbiente({ ...pacoteFormato('llvm'), '/proj/principal.delegua': linhas.join('\n') });
            documento = criarDocumento('/proj/principal.delegua', linhas);
            diagnosticos = await executarAnalises(documento, '/proj', ambiente);
        });

        it('analisa sem erros, e importar("json") segue como biblioteca', () => {
            expect(erros(diagnosticos).map(d => `${d.range.start.line + 1}: ${d.message}`))
                .toEqual([expect.stringMatching(/^7: /)]);
        });

        it('registra os módulos pelo nome local', () => {
            const modulos = obterResultado(documento.uri)?.modulosImportados ?? {};
            expect(Object.keys(modulos).sort()).toEqual(['f', 'm']);
            expect(modulos.m.caminhoAbsoluto).toBe('/proj/pacotes/llvm/formato/formato.delegua');
        });

        it('documenta membros de `tudo como` e de `importar(...)`', () => {
            for (const linha of [4, 5]) {
                const hover = proverDocumentacaoEmCodigo(documento, posicao(linhas, linha, 'entreColchetes'));
                expect((hover?.contents as any).value).toContain('entreColchetes(t: texto)');
            }
        });

        it('localiza membros no arquivo do pacote', () => {
            const local = proverDefinicao(documento, posicao(linhas, 5, 'entreColchetes'), ambiente);
            expect(local).toEqual({
                uri: 'file:///proj/pacotes/llvm/formato/formato.delegua',
                range: { start: { line: 4, character: 7 }, end: { line: 4, character: 21 } },
            });
        });

        it('completa os membros do módulo após o ponto', () => {
            const itens = proverItensCompletude(documento, { line: 6, character: 2 });
            expect(itens.map(i => i.label).sort()).toEqual(['Moldura', 'entreColchetes', 'realizacao_llvm']);
            expect(itens.find(i => i.label === 'entreColchetes')?.detail).toBe('entreColchetes(t: texto): texto');
        });
    });

    it('relata arquivo inexistente em importar(...)', async () => {
        const linhas = ['var m = importar("./nao-existe.delegua")'];
        const ambiente = criarAmbiente({ '/proj/principal.delegua': linhas.join('\n') });
        const diagnosticos = await executarAnalises(criarDocumento('/proj/principal.delegua', linhas), '/proj', ambiente);
        expect(erros(diagnosticos).map(d => d.message)).toEqual([expect.stringContaining('nao-existe')]);
    });

    it('mantém o tipo módulo no núcleo para importar(...) de pacote', async () => {
        const ambiente = criarAmbiente(pacoteFormato('llvm'));
        const avaliador = new AvaliadorSintaticoComImportacao(criarContextoImportacao(ambiente), '/proj/principal.delegua');
        const retorno = await avaliador.analisar(new Lexador().mapear(['var m = importar("formato")\0'], 1), 1);
        expect((retorno.declaracoes[0] as any).tipo).toBe('módulo');
        const semantico = await new AnalisadorSemantico().analisar(retorno.declaracoes);
        expect(semantico.diagnosticos.filter((d: any) => d.severidade === 0)).toEqual([]);
    });
});
