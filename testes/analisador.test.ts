import { expirarTudo } from '../fontes/analise/cache-analise';
import { executarAnalises } from '../fontes/analisador';
import { DocumentoLSPInterface } from '../fontes/interfaces/documento-lsp-interface';
import { DiagnosticSeverity, DiagnosticTag } from 'vscode-languageserver-types';

function criarDocumento(texto: string, extensao: string, versao = 1): DocumentoLSPInterface {
    const uri = `file:///teste.${extensao}`;
    return {
        uri,
        nomeArquivo: `teste.${extensao}`,
        texto,
        linhas: texto.split('\n'),
        versao,
        languageId: extensao,
    };
}

describe('analisador', () => {
    beforeEach(() => {
        expirarTudo();
    });

    describe('executarAnalises()', () => {
        describe('Delégua', () => {
            it('retorna lista vazia de diagnósticos para código válido', async () => {
                const doc = criarDocumento('escreva("oi")', 'delegua');
                const diagnosticos = await executarAnalises(doc, '');
                expect(diagnosticos).toHaveLength(0);
            });

            it('retorna diagnóstico de erro para código inválido', async () => {
                const doc = criarDocumento('var = 10', 'delegua');
                const diagnosticos = await executarAnalises(doc, '');
                expect(diagnosticos.length).toBeGreaterThan(0);
                expect(diagnosticos[0].source).toBe('delegua');
            });

            it('retorna diagnósticos para múltiplos erros sintáticos', async () => {
                const doc = criarDocumento('var = \nconst =', 'delegua');
                const diagnosticos = await executarAnalises(doc, '');
                expect(diagnosticos.length).toBeGreaterThan(0);
            });

            it('publica variável não usada como aviso, marcada como desnecessária', async () => {
                const doc = criarDocumento('var naoUsada = 1', 'delegua');
                const diagnosticos = await executarAnalises(doc, '');
                const naoUsada = diagnosticos.find(d => d.message.includes("'naoUsada'"));
                expect(naoUsada).toBeDefined();
                expect(naoUsada!.severity).toBe(DiagnosticSeverity.Warning);
                expect(naoUsada!.tags).toEqual([DiagnosticTag.Unnecessary]);
                // Com colunas do núcleo, o intervalo cobre o nome; sem elas, a linha.
                const trecho = 'var naoUsada = 1'.slice(naoUsada!.range.start.character, naoUsada!.range.end.character);
                expect(['naoUsada', 'var naoUsada = 1']).toContain(trecho);
            });

            it('publica erro semântico como erro, com código de diagnóstico', async () => {
                const doc = criarDocumento('const valor = 10\nvalor = 20\nescreva(valor)', 'delegua');
                const diagnosticos = await executarAnalises(doc, '');
                const constante = diagnosticos.find(d => d.message.includes("Constante 'valor'"));
                expect(constante).toBeDefined();
                expect(constante!.severity).toBe(DiagnosticSeverity.Error);
                expect(constante!.range.start.line).toBe(1);
                expect(typeof constante!.code).toBe('string');
            });

            it('mantém a análise semântica fora da declaração com erro sintático', async () => {
                const codigo = [
                    'const valor = 10',
                    'valor = 20',
                    'escreva(valor)',
                    'funcao quebrada() {',
                    '    var = 1',
                    '}',
                ].join('\n');
                const doc = criarDocumento(codigo, 'delegua');
                const diagnosticos = await executarAnalises(doc, '');
                expect(diagnosticos.some(d => d.message.includes("Constante 'valor'"))).toBe(true);
                expect(diagnosticos.some(d => d.severity === DiagnosticSeverity.Error && d.range.start.line >= 3)).toBe(true);
            });

            it('não publica aviso de não usada quando há erro sintático no arquivo', async () => {
                const codigo = [
                    'var usadaNaFuncaoQuebrada = 1',
                    'funcao quebrada() {',
                    '    var = usadaNaFuncaoQuebrada',
                    '}',
                ].join('\n');
                const doc = criarDocumento(codigo, 'delegua');
                const diagnosticos = await executarAnalises(doc, '');
                expect(diagnosticos.some(d => d.message.includes('nunca usada'))).toBe(false);
            });

            it('aceita importação estruturada de arquivo', async () => {
                const doc = criarDocumento('importar { algo } de "./modulo"\nescreva(algo)', 'delegua');
                const diagnosticos = await executarAnalises(doc, '');
                expect(diagnosticos.filter(d => d.range.start.line === 0 && d.severity === DiagnosticSeverity.Error)).toHaveLength(0);
            });

            it('usa cache na segunda chamada com mesmo hash', async () => {
                const doc = criarDocumento('var x = 1', 'delegua');
                const primeira = await executarAnalises(doc, '');
                const segunda = await executarAnalises(doc, '');
                expect(primeira).toEqual(segunda);
            });

            it('armazena declarações no cache após análise', async () => {
                const { obterResultado } = await import('../fontes/analise/cache-analise');
                const doc = criarDocumento('var nome = "Delégua"', 'delegua');
                await executarAnalises(doc, '');
                const resultado = obterResultado(doc.uri);
                expect(resultado).toBeDefined();
                expect(resultado!.avaliadorSintatico.declaracoes.length).toBeGreaterThan(0);
            });
        });

        describe('opções do pipeline', () => {
            it('usa a fábrica de analisadores informada para o dialeto', async () => {
                const { Lexador } = await import('@designliquido/delegua/lexador');
                const { AvaliadorSintatico } = await import('@designliquido/delegua/avaliador-sintatico');
                const fabrica = jest.fn(() => ({
                    lexador: new Lexador(),
                    avaliadorSintatico: new AvaliadorSintatico(),
                    analisadorSemantico: undefined,
                }));
                const doc = criarDocumento('var naoUsada = 1', 'delegua');

                const diagnosticos = await executarAnalises(doc, '', undefined, { fabricas: { delegua: fabrica } });

                expect(fabrica).toHaveBeenCalledWith(doc, undefined);
                // Sem analisador semântico, não há aviso de variável não usada.
                expect(diagnosticos).toEqual([]);
            });

            it('encontra a fábrica pela extensão canônica do dialeto', async () => {
                const { LexadorPitugues } = await import('@designliquido/delegua/lexador');
                const { AvaliadorSintaticoPitugues } = await import('@designliquido/delegua/avaliador-sintatico');
                const fabrica = jest.fn(() => ({
                    lexador: new LexadorPitugues(),
                    avaliadorSintatico: new AvaliadorSintaticoPitugues(),
                }));

                await executarAnalises(criarDocumento('escreva(1)', 'pitu'), '', undefined, { fabricas: { pitugues: fabrica } });

                expect(fabrica).toHaveBeenCalledTimes(1);
            });

            it('registra as definições sob a chave informada, calculada após a fábrica', async () => {
                const { obterDefinicoes } = await import('../fontes/analise/cache-definicoes');
                let contexto = 'antes';
                const doc = criarDocumento(['classe Ponto {', '}', 'escreva(Ponto())'].join('\n'), 'delegua');

                await executarAnalises(doc, '', undefined, {
                    fabricas: {
                        delegua: async () => {
                            contexto = 'projeto-x';
                            const { Lexador } = await import('@designliquido/delegua/lexador');
                            const { AvaliadorSintatico } = await import('@designliquido/delegua/avaliador-sintatico');
                            return { lexador: new Lexador(), avaliadorSintatico: new AvaliadorSintatico() };
                        },
                    },
                    chaveDefinicoes: () => `${contexto}::liquido`,
                });

                expect(Object.keys(obterDefinicoes('projeto-x::liquido') ?? {})).toContain('Ponto');
            });

            it('aceita Excecao como superclasse', async () => {
                const codigo = [
                    'classe ErroProprio herda Excecao {',
                    '    construtor(mensagem: texto) {',
                    '        super.construtor(mensagem)',
                    '    }',
                    '}',
                    'falhar ErroProprio("x")',
                ].join('\n');

                const diagnosticos = await executarAnalises(criarDocumento(codigo, 'delegua'), '');

                expect(diagnosticos.filter(d => d.message.includes('Excecao'))).toEqual([]);
            });

            it('conhece os nomes do módulo testes em arquivos de teste', async () => {
                const doc = {
                    ...criarDocumento([
                        'grupo("g", funcao() {',
                        '    teste("t", funcao() {',
                        '        afirmar(verdadeiro)',
                        '    })',
                        '})',
                    ].join('\n'), 'delegua'),
                    nomeArquivo: 'exemplo.teste.delegua',
                    languageId: 'delegua-testes',
                };

                const diagnosticos = await executarAnalises(doc, '');

                expect(diagnosticos.filter(d => d.message.includes('não definida'))).toEqual([]);
            });
        });

        describe('Extensões não suportadas', () => {
            it('retorna lista vazia para extensão desconhecida', async () => {
                const doc = criarDocumento('anything', 'js');
                const diagnosticos = await executarAnalises(doc, '');
                expect(diagnosticos).toHaveLength(0);
            });

            it('retorna lista vazia para extensão .txt', async () => {
                const doc = criarDocumento('hello world', 'txt');
                const diagnosticos = await executarAnalises(doc, '');
                expect(diagnosticos).toHaveLength(0);
            });
        });

        describe('Dialeto VisuAlg', () => {
            it('analisa código VisuAlg válido sem erros', async () => {
                const codigo = [
                    'algoritmo "teste"',
                    'var',
                    '   x: inteiro',
                    'inicio',
                    '   x <- 1',
                    'fimalgoritmo',
                ].join('\n');
                const doc = criarDocumento(codigo, 'alg');
                const diagnosticos = await executarAnalises(doc, '');
                expect(diagnosticos).toHaveLength(0);
            });
        });
    });
});
