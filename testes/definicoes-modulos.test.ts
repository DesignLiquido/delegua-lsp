import * as caminhoPosix from 'path/posix';
import { DiagnosticSeverity } from 'vscode-languageserver-types';

import { limparCacheModulos, tipoDeBibliotecaParaAnalise } from '../fontes/analise/avaliador-sintatico-com-importacao';
import { expirarTudo, obterResultado } from '../fontes/analise/cache-analise';
import { executarAnalises } from '../fontes/analisador';
import { proverItensCompletude } from '../fontes/capacidades/completude';
import { proverDocumentacaoEmCodigo } from '../fontes/capacidades/documentacao-em-codigo';
import {
    carregarDefinicoesRealizacao,
    COPIAS_DEFINICOES_MODULOS,
    limparCacheDefinicoesModulos,
    localizarModuloBiblioteca,
} from '../fontes/definicoes-modulos/leitor';
import { AmbienteLSPInterface } from '../fontes/interfaces/ambiente-lsp-interface';
import { DocumentoLSPInterface } from '../fontes/interfaces/documento-lsp-interface';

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

/** `node_modules/@designliquido/delegua-node` instalado no projeto, com definições próprias. */
const nodeInstalado = {
    '/proj/node_modules/@designliquido/delegua-node/package.json': JSON.stringify({
        name: '@designliquido/delegua-node',
        delegua: { definicoesModulos: './definicoes-modulos.json' },
    }),
    '/proj/node_modules/@designliquido/delegua-node/definicoes-modulos.json': JSON.stringify({
        versaoFormato: 1,
        realizacao: 'node',
        modulos: {
            saudacao: {
                documentacao: 'Saudações.',
                membros: { ola: { argumentos: [{ nome: 'nome', tipo: 'texto' }], tipoRetorno: 'texto' } },
            },
        },
    }),
};

const erros = (diagnosticos: any[]) => diagnosticos.filter((d) => d.severity === DiagnosticSeverity.Error);

describe('definições de módulos de bibliotecas', () => {
    beforeEach(() => {
        expirarTudo();
        limparCacheModulos();
        limparCacheDefinicoesModulos();
    });

    describe('leitor', () => {
        it('usa a cópia do delegua-lsp quando o projeto não tem o pacote', async () => {
            const carregadas = await carregarDefinicoesRealizacao(criarAmbiente({}), '/proj/src', 'llvm');
            expect(carregadas?.origem).toBe('copia');
            expect(carregadas?.definicoes).toBe(COPIAS_DEFINICOES_MODULOS.llvm);
        });

        it('prefere o pacote instalado no projeto, procurando nos diretórios acima', async () => {
            const carregadas = await carregarDefinicoesRealizacao(criarAmbiente(nodeInstalado), '/proj/src/sub', 'node');
            expect(carregadas?.origem).toBe('projeto');
            expect(Object.keys(carregadas!.definicoes.modulos)).toEqual(['saudacao']);
        });

        it('prefere o arquivo configurado, e ignora arquivos de formato desconhecido', async () => {
            const ambiente = criarAmbiente({
                ...nodeInstalado,
                '/config/node.json': JSON.stringify({ versaoFormato: 1, realizacao: 'node', modulos: { x: { membros: {} } } }),
                '/config/invalido.json': JSON.stringify({ versaoFormato: 99, modulos: {} }),
            });
            expect((await carregarDefinicoesRealizacao(ambiente, '/proj', 'node', '/config/node.json'))?.origem).toBe('configurada');
            limparCacheDefinicoesModulos();
            expect((await carregarDefinicoesRealizacao(ambiente, '/proj', 'node', '/config/invalido.json'))?.origem).toBe('projeto');
        });

        it('usa a primeira realização, na ordem dada, que tem o módulo', async () => {
            const ambiente = criarAmbiente({});
            expect((await localizarModuloBiblioteca(ambiente, '/proj', 'rede', ['llvm', 'cgd', 'node']))?.realizacao).toBe('llvm');
            expect((await localizarModuloBiblioteca(ambiente, '/proj', 'rede', ['node', 'llvm']))?.realizacao).toBe('node');
            // `brasil` só existe no node.
            expect((await localizarModuloBiblioteca(ambiente, '/proj', 'brasil', ['llvm', 'cgd', 'node']))?.realizacao).toBe('node');
            expect(await localizarModuloBiblioteca(ambiente, '/proj', 'brasil', ['llvm'])).toBeUndefined();
            expect(await localizarModuloBiblioteca(ambiente, '/proj', 'constructor', ['llvm'])).toBeUndefined();
        });
    });

    it('converte tipos publicados em tipos da análise', () => {
        expect(tipoDeBibliotecaParaAnalise('texto')).toBe('texto');
        expect(tipoDeBibliotecaParaAnalise('longo')).toBe('inteiro');
        expect(tipoDeBibliotecaParaAnalise('opaco:soquete')).toBe('qualquer');
        expect(tipoDeBibliotecaParaAnalise('texto[]')).toBe('texto[]');
        expect(tipoDeBibliotecaParaAnalise('ObjetoData[]')).toBe('vetor');
    });

    describe('análise e capacidades', () => {
        const linhas = [
            'var rede = importar("rede")',                         // 1
            'var codificado = rede.codificarComponenteUrl("a b")', // 2
            'importar tudo como p de "processo"',                  // 3
            'var so = p.sistemaOperacional()',                     // 4
            'var j = importar("json")',                            // 5
            'rede.',                                               // 6
            'escreva(codificado, so, j)',                          // 7
        ];

        async function analisar(arquivos: Record<string, string> = {}) {
            const documento = criarDocumento('/proj/principal.delegua', linhas);
            const diagnosticos = await executarAnalises(documento, '/proj', criarAmbiente(arquivos));
            return { documento, diagnosticos, resultado: obterResultado(documento.uri)! };
        }

        it('registra as bibliotecas pelo nome local, com a realização de maior precedência', async () => {
            const { resultado, diagnosticos } = await analisar();
            // A linha 6 (`rede.`) continua na 7 (`rede.escreva(...)`), sem erro de sintaxe.
            expect(erros(diagnosticos)).toEqual([]);
            const bibliotecas = resultado.bibliotecasImportadas!;
            expect(Object.keys(bibliotecas).sort()).toEqual(['j', 'p', 'rede']);
            expect(bibliotecas.rede).toEqual(expect.objectContaining({ nome: 'rede', realizacao: 'llvm' }));
            // No llvm, `json` trabalha com valores opacos.
            expect(bibliotecas.j.definicao.membros.textoParaJson.tipoRetorno).toBe('opaco:json');
        });

        it('segue as realizações declaradas pelo projeto', async () => {
            const { resultado } = await analisar({ '/proj/pacoteca.jsonc': '{ "realizacoes": ["node"] }' });
            expect(resultado.bibliotecasImportadas!.j.realizacao).toBe('node');
            // As assinaturas de `json` são as mesmas nas duas realizações; a documentação, não.
            const definicao = resultado.bibliotecasImportadas!.j.definicao;
            expect(definicao).toEqual(COPIAS_DEFINICOES_MODULOS.node.modulos.json);
            expect(definicao).not.toEqual(COPIAS_DEFINICOES_MODULOS.llvm.modulos.json);
        });

        it('tipa as chamadas a membros', async () => {
            const { resultado } = await analisar();
            const declaracoes: any[] = resultado.avaliadorSintatico.declaracoes;
            const tipoDe = (nome: string) => declaracoes.find((d) => d.simbolo?.lexema === nome)?.tipo;
            expect(tipoDe('rede')).toBe('módulo');
            expect(tipoDe('codificado')).toBe('texto');
            expect(tipoDe('so')).toBe('texto');
        });

        it('documenta membros e o nome local da biblioteca', async () => {
            const { documento } = await analisar();
            const hover = (linha: number, palavra: string) =>
                (proverDocumentacaoEmCodigo(documento, {
                    line: linha - 1,
                    character: linhas[linha - 1].indexOf(palavra) + 1,
                })?.contents as any)?.value as string;

            const membro = hover(2, 'codificarComponenteUrl');
            expect(membro).toContain('(rede) codificarComponenteUrl(texto: texto): texto');
            expect(membro).toContain('componente de URL');
            expect(hover(4, 'sistemaOperacional')).toContain('(processo) sistemaOperacional(): texto');
            expect(hover(2, 'rede')).toContain('(módulo) rede: rede (realização llvm)');
        });

        it('completa os membros após o ponto', async () => {
            const { documento } = await analisar();
            const itens = proverItensCompletude(documento, { line: 5, character: 5 });
            const codificar = itens.find((item) => item.label === 'codificarComponenteUrl');
            expect(itens).toHaveLength(Object.keys(COPIAS_DEFINICOES_MODULOS.llvm.modulos.rede.membros).length);
            expect(codificar?.detail).toBe('codificarComponenteUrl(texto: texto): texto');
            expect((codificar?.documentation as any)?.value).toContain('componente de URL');
        });
    });
});
