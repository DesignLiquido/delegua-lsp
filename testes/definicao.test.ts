import * as caminhoPosix from 'path/posix';

import { limparCacheModulos } from '../fontes/analise/avaliador-sintatico-com-importacao';
import { expirarTudo, obterResultado } from '../fontes/analise/cache-analise';
import { executarAnalises, garantirResultadoAnalise } from '../fontes/analisador';
import { proverDefinicao } from '../fontes/capacidades/definicao';
import { proverDocumentacaoEmCodigo } from '../fontes/capacidades/documentacao-em-codigo';
import { proverReferencias } from '../fontes/capacidades/referencias';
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

const modulo = [
    'funcao dobro(x: inteiro): inteiro {',
    '    retorna x * 2',
    '}',
    '',
    'var limite: inteiro = 10',
].join('\n');

const linhasPrincipal = [
    'importar { dobro, limite } de "./modulo"',
    '',
    'classe Contador {',
    '    contar(): inteiro { retorna dobro(limite) }',
    '}',
    '',
    'escreva(Contador().contar())',
];

/** Posição (a partir de 0) dentro da palavra, na linha (a partir de 1). */
function posicao(linhas: string[], linha: number, palavra: string, ocorrencia = 0) {
    let coluna = -1;
    for (let i = 0; i <= ocorrencia; i++) {
        coluna = linhas[linha - 1].indexOf(palavra, coluna + 1);
    }
    return { line: linha - 1, character: coluna + 1 };
}

describe('definição, documentação e referências', () => {
    let ambiente: AmbienteLSPInterface;
    let documento: DocumentoLSPInterface;

    beforeEach(async () => {
        expirarTudo();
        limparCacheModulos();
        ambiente = criarAmbiente({
            '/proj/modulo.delegua': modulo,
            '/proj/principal.delegua': linhasPrincipal.join('\n'),
        });
        documento = criarDocumento('/proj/principal.delegua', linhasPrincipal);
        await executarAnalises(documento, '/proj', ambiente);
    });

    describe('elementos importados', () => {
        it('localiza a função importada no módulo', () => {
            const local = proverDefinicao(documento, posicao(linhasPrincipal, 1, 'dobro'), ambiente);
            expect(local).toEqual({
                uri: 'file:///proj/modulo.delegua',
                range: { start: { line: 0, character: 7 }, end: { line: 0, character: 12 } },
            });
        });

        it('localiza a variável importada no módulo', () => {
            const local = proverDefinicao(documento, posicao(linhasPrincipal, 1, 'limite'), ambiente);
            expect(local?.uri).toBe('file:///proj/modulo.delegua');
            expect(local?.range.start).toEqual({ line: 4, character: 4 });
        });

        it('documenta a função importada', () => {
            const documentacao = proverDocumentacaoEmCodigo(documento, posicao(linhasPrincipal, 4, 'dobro'));
            expect((documentacao?.contents as any).value).toContain('dobro(x: inteiro)');
        });
    });

    it('usa colunas a partir de 0 na definição de classe do próprio documento', () => {
        const local = proverDefinicao(documento, posicao(linhasPrincipal, 7, 'Contador'), ambiente);
        expect(local).toEqual({
            uri: documento.uri,
            range: { start: { line: 2, character: 7 }, end: { line: 2, character: 15 } },
        });
    });

    it('exclui a declaração das referências quando pedido', async () => {
        const comDeclaracao = await proverReferencias(documento, posicao(linhasPrincipal, 7, 'Contador'), true, '/proj', ambiente);
        const semDeclaracao = await proverReferencias(documento, posicao(linhasPrincipal, 7, 'Contador'), false, '/proj', ambiente);
        expect(comDeclaracao.map(l => l.range.start)).toEqual([
            { line: 2, character: 7 },
            { line: 6, character: 8 },
        ]);
        expect(semDeclaracao.map(l => l.range.start)).toEqual([{ line: 6, character: 8 }]);
    });

    describe('garantirResultadoAnalise', () => {
        it('devolve o resultado em cache sem analisar de novo', async () => {
            const { resultado, diagnosticos } = await garantirResultadoAnalise(documento, '/proj', ambiente);
            expect(resultado).toBe(obterResultado(documento.uri));
            expect(diagnosticos).toBeUndefined();
        });

        it('analisa de novo quando o resultado expirou', async () => {
            expirarTudo();
            const { resultado, diagnosticos } = await garantirResultadoAnalise(documento, '/proj', ambiente);
            expect(resultado).toBeDefined();
            expect(diagnosticos).toEqual([]);
            expect(proverDefinicao(documento, posicao(linhasPrincipal, 1, 'dobro'), ambiente)?.uri)
                .toBe('file:///proj/modulo.delegua');
        });
    });
});
