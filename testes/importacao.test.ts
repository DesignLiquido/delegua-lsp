import * as caminhoPosix from 'path/posix';
import { DiagnosticSeverity } from 'vscode-languageserver-types';

import { limparCacheModulos, uriParaCaminho } from '../fontes/analise/avaliador-sintatico-com-importacao';
import { expirarTudo, obterResultado } from '../fontes/analise/cache-analise';
import { executarAnalises } from '../fontes/analisador';
import { AmbienteLSPInterface } from '../fontes/interfaces/ambiente-lsp-interface';
import { DocumentoLSPInterface } from '../fontes/interfaces/documento-lsp-interface';

/** Ambiente em memória, com caminhos POSIX. */
function criarAmbiente(arquivos: Record<string, string>): AmbienteLSPInterface & { leituras: string[] } {
    const leituras: string[] = [];
    return {
        leituras,
        sistemaArquivos: {
            async lerArquivoTexto(caminho: string) {
                leituras.push(caminho);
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

function criarDocumento(caminho: string, linhas: string[], versao = 1): DocumentoLSPInterface {
    const texto = linhas.join('\n');
    return {
        uri: `file://${caminho}`,
        nomeArquivo: caminho,
        texto,
        linhas,
        versao,
        languageId: 'delegua',
    };
}

const erros = (diagnosticos: any[]) => diagnosticos.filter((d) => d.severity === DiagnosticSeverity.Error);

describe('importações de arquivos', () => {
    beforeEach(() => {
        expirarTudo();
        limparCacheModulos();
    });

    it('tipa instâncias de classes importadas', async () => {
        const ambiente = criarAmbiente({
            '/proj/cliente.delegua': [
                'classe Cliente {',
                '    nome: texto',
                '    construtor(nome: texto) { isto.nome = nome }',
                '    saudar(): texto { retorna "olá, " + isto.nome }',
                '}',
            ].join('\n'),
        });
        const documento = criarDocumento('/proj/principal.delegua', [
            'importar { Cliente } de "./cliente"',
            'funcao usar(cliente: Cliente): texto {',
            '    retorna cliente.saudar()',
            '}',
            'escreva(usar(Cliente("Ana")))',
        ]);

        const diagnosticos = await executarAnalises(documento, '/proj', ambiente);

        expect(erros(diagnosticos)).toEqual([]);
    });

    it('aceita interface importada em implementa', async () => {
        const ambiente = criarAmbiente({
            '/proj/fala.delegua': ['interface Fala {', '    falar(): texto', '}'].join('\n'),
        });
        const documento = criarDocumento('/proj/gato.delegua', [
            'importar { Fala } de "./fala"',
            'classe Gato implementa Fala {',
            '    falar(): texto { retorna "miau" }',
            '}',
            'escreva(Gato().falar())',
        ]);

        const diagnosticos = await executarAnalises(documento, '/proj', ambiente);

        expect(diagnosticos.filter((d) => d.message.includes("Interface 'Fala'"))).toEqual([]);
    });

    it('aponta arquivo inexistente na linha da importação, sem erros em cascata', async () => {
        const ambiente = criarAmbiente({});
        const documento = criarDocumento('/proj/principal.delegua', [
            'importar { algo } de "./nao-existe"',
            'escreva(algo)',
        ]);

        const diagnosticos = await executarAnalises(documento, '/proj', ambiente);

        expect(erros(diagnosticos)).toHaveLength(1);
        expect(erros(diagnosticos)[0].range.start.line).toBe(0);
        expect(erros(diagnosticos)[0].message).toContain('./nao-existe');
    });

    it('aponta elemento ausente no módulo importado', async () => {
        const ambiente = criarAmbiente({
            '/proj/modulo.delegua': 'funcao dobro(x: inteiro): inteiro { retorna x * 2 }',
        });
        const documento = criarDocumento('/proj/principal.delegua', [
            'importar { dobro, triplo } de "./modulo"',
            'escreva(dobro(2))',
            'escreva(triplo(2))',
        ]);

        const diagnosticos = await executarAnalises(documento, '/proj', ambiente);

        expect(erros(diagnosticos).map((d) => d.message)).toEqual([
            "O elemento 'triplo' não foi encontrado no módulo importado.",
        ]);
        expect(erros(diagnosticos)[0].range.start.line).toBe(0);
    });

    it('aceita nome reexportado pelo módulo importado', async () => {
        const ambiente = criarAmbiente({
            '/proj/a.delegua': 'funcao dobro(x: inteiro): inteiro { retorna x * 2 }',
            '/proj/b.delegua': 'importar { dobro } de "./a"',
        });
        const documento = criarDocumento('/proj/principal.delegua', [
            'importar { dobro } de "./b"',
            'escreva(dobro(2))',
        ]);

        const diagnosticos = await executarAnalises(documento, '/proj', ambiente);

        expect(erros(diagnosticos)).toEqual([]);
    });

    it('resolve pacotes da Pacoteca a partir dos diretórios acima do arquivo', async () => {
        const ambiente = criarAmbiente({
            '/proj/pacotes/delegua/formato/pacoteca.jsonc': '{ // comentário\n "pontoDeEntrada": "fontes/inicio.delegua", }',
            '/proj/pacotes/delegua/formato/fontes/inicio.delegua': 'classe Formato { aplicar(t: texto): texto { retorna t } }',
        });
        const documento = criarDocumento('/proj/src/principal.delegua', [
            'importar { Formato } de "formato"',
            'funcao usar(f: Formato): texto { retorna f.aplicar("x") }',
            'escreva(usar(Formato()))',
        ]);

        const diagnosticos = await executarAnalises(documento, '/proj', ambiente);

        expect(erros(diagnosticos)).toEqual([]);
        expect(ambiente.leituras).toContain('/proj/pacotes/delegua/formato/fontes/inicio.delegua');
    });

    it('trata nome sem pacote correspondente como biblioteca, sem erro', async () => {
        const ambiente = criarAmbiente({});
        const documento = criarDocumento('/proj/principal.delegua', [
            'importar { analisar } de "json"',
            'escreva(analisar("{}"))',
        ]);

        const diagnosticos = await executarAnalises(documento, '/proj', ambiente);

        expect(erros(diagnosticos)).toEqual([]);
    });

    it('termina em importações circulares', async () => {
        const ambiente = criarAmbiente({
            '/proj/a.delegua': ['importar { b } de "./b"', 'funcao a() { retorna b() }'].join('\n'),
            '/proj/b.delegua': ['importar { a } de "./a"', 'funcao b() { retorna 1 }'].join('\n'),
        });
        const documento = criarDocumento('/proj/principal.delegua', [
            'importar { a } de "./a"',
            'escreva(a())',
        ]);

        const diagnosticos = await executarAnalises(documento, '/proj', ambiente);

        expect(erros(diagnosticos)).toEqual([]);
    });

    it('registra os módulos lidos como dependências e relê módulo alterado', async () => {
        const arquivos: Record<string, string> = {
            '/proj/modulo.delegua': 'funcao dobro(x: inteiro): inteiro { retorna x * 2 }',
        };
        const ambiente = criarAmbiente(arquivos);
        const linhas = ['importar { dobro } de "./modulo"', 'escreva(dobro(2))'];

        await executarAnalises(criarDocumento('/proj/principal.delegua', linhas, 1), '/proj', ambiente);
        expect(obterResultado('file:///proj/principal.delegua')).toBeDefined();

        arquivos['/proj/modulo.delegua'] = 'funcao outra() { retorna 1 }';
        const diagnosticos = await executarAnalises(criarDocumento('/proj/principal.delegua', linhas, 2), '/proj', ambiente);

        expect(erros(diagnosticos).map((d) => d.message)).toEqual([
            "O elemento 'dobro' não foi encontrado no módulo importado.",
        ]);
    });
});

describe('uriParaCaminho()', () => {
    it('converte URIs de arquivo', () => {
        expect(uriParaCaminho('file:///d%3A/proj/a.delegua')).toBe('d:/proj/a.delegua');
        expect(uriParaCaminho('file:///home/proj/a.delegua')).toBe('/home/proj/a.delegua');
        expect(uriParaCaminho('untitled:Untitled-1')).toBeUndefined();
    });
});
