import * as caminhoPosix from 'path/posix';
import { DiagnosticSeverity } from 'vscode-languageserver-types';

import { limparCacheModulos } from '../fontes/analise/avaliador-sintatico-com-importacao';
import { expirarTudo } from '../fontes/analise/cache-analise';
import { executarAnalises } from '../fontes/analisador';
import { proverDocumentacaoEmCodigo } from '../fontes/capacidades/documentacao-em-codigo';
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

/** Pacote llvm `saudacao`, com uma classe estrangeira ligada a uma biblioteca C. */
const pacoteSaudacao = {
    '/proj/pacotes/llvm/saudacao/pacoteca.jsonc':
        '{ "nome": "saudacao", "realizacoes": ["llvm"], "pontoDeEntrada": "saudacao.delegua" }',
    '/proj/pacotes/llvm/saudacao/saudacao.delegua': [
        '/** Funções da biblioteca de saudações. */',
        '@definicao(biblioteca="nativo", prefixo="saudacao_nativo_")',
        'classe estrangeira Nativo {',
        '    /** Dobra o número. */',
        '    dobro(x: inteiro): inteiro',
        '    @definicao(simbolo="saudacao_triplo")',
        '    triplo(x: inteiro): inteiro',
        '}',
        '',
        'classe Comum {',
        '    metodo() {',
        '        retorna 1',
        '    }',
        '}',
    ].join('\n'),
};

describe('origem nativa de classes estrangeiras na documentação', () => {
    const linhas = [
        'importar { Nativo, Comum } de "saudacao"',   // 1
        'importar tudo como s de "saudacao"',         // 2
        'escreva(Nativo.dobro(2))',                   // 3
        'escreva(s.Nativo.triplo(2))',                // 4
        'escreva(Comum)',                             // 5
    ];
    const documento: DocumentoLSPInterface = {
        uri: 'file:///proj/principal.delegua',
        nomeArquivo: '/proj/principal.delegua',
        texto: linhas.join('\n'),
        linhas,
        versao: 1,
        languageId: 'delegua',
    };

    const hover = (linha: number, palavra: string, ocorrencia = 0) => {
        let coluna = -1;
        for (let i = 0; i <= ocorrencia; i++) coluna = linhas[linha - 1].indexOf(palavra, coluna + 1);
        return (proverDocumentacaoEmCodigo(documento, { line: linha - 1, character: coluna + 1 })?.contents as any)
            ?.value as string | undefined;
    };

    beforeAll(async () => {
        expirarTudo();
        limparCacheModulos();
        const diagnosticos = await executarAnalises(documento, '/proj', criarAmbiente(pacoteSaudacao));
        expect(diagnosticos.filter((d) => d.severity === DiagnosticSeverity.Error)).toEqual([]);
    });

    it('mostra o símbolo C e a biblioteca de métodos de classes importadas', () => {
        const conteudo = hover(3, 'dobro');
        expect(conteudo).toContain('(Nativo) dobro(x: inteiro)');
        expect(conteudo).toContain('Dobra o número.');
        expect(conteudo).toContain('Função nativa `saudacao_nativo_dobro`, da biblioteca `nativo`.');
    });

    it('usa o símbolo de `@definicao` no método, também por um módulo', () => {
        expect(hover(4, 'triplo')).toContain('Função nativa `saudacao_triplo`, da biblioteca `nativo`.');
    });

    it('mostra biblioteca e prefixo na classe estrangeira', () => {
        const conteudo = hover(4, 'Nativo');
        expect(conteudo).toContain('classe estrangeira Nativo');
        expect(conteudo).toContain('Classe estrangeira da biblioteca nativa `nativo`, com prefixo `saudacao_nativo_`.');
    });

    it('não acrescenta origem nativa a classes comuns', () => {
        const conteudo = hover(5, 'Comum');
        expect(conteudo).toContain('classe Comum');
        expect(conteudo).not.toContain('nativ');
    });
});
