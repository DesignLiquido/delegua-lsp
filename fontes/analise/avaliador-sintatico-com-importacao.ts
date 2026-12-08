import { Chamada, cyrb53, Literal } from '@designliquido/delegua';
import { AvaliadorSintatico } from '@designliquido/delegua/avaliador-sintatico';
import {
    Classe,
    Const,
    Declaracao,
    FuncaoDeclaracao,
    Importar,
    InterfaceDeclaracao,
    Var,
} from '@designliquido/delegua/declaracoes';
import { InformacaoElementoSintatico } from '@designliquido/delegua/informacao-elemento-sintatico';
import { RetornoAvaliadorSintaticoInterface, SimboloInterface } from '@designliquido/delegua/interfaces';
import { Lexador } from '@designliquido/delegua/lexador';

import { AmbienteLSPInterface } from '../interfaces/ambiente-lsp-interface';
import { localizarModuloBiblioteca, ModuloBibliotecaInterface } from '../definicoes-modulos/leitor';

/**
 * Resultado da análise de um módulo importado: o que o arquivo que importa
 * precisa conhecer para tipar os nomes importados.
 */
export interface ModuloAnalisadoInterface {
    caminhoAbsoluto: string;
    declaracoes: Declaracao[];
    /** Classes conhecidas pelo módulo, inclusive as que ele mesmo importou. */
    classes: { [nome: string]: Classe };
    /** Nomes que o próprio módulo importou e que, portanto, pode reexportar. */
    nomesImportados: Set<string>;
    /** Arquivos lidos para analisar o módulo (ele e suas dependências), com o hash de cada conteúdo. */
    arquivosLidos: Map<string, number>;
}

/**
 * Estado compartilhado pelos avaliadores de uma mesma análise: o arquivo
 * principal e todos os módulos que ele importa, direta ou indiretamente.
 */
export interface ContextoImportacaoInterface {
    ambiente: AmbienteLSPInterface;
    /** Módulos já analisados nesta análise, por caminho absoluto. */
    modulos: Map<string, ModuloAnalisadoInterface>;
    /** Módulos em análise, para detectar importações circulares. */
    emAnalise: Set<string>;
    /**
     * Realizações (`llvm`, `cgd`, `node`) em que pacotes são procurados, em
     * ordem. Sem esta opção, vale a ordem de `ordenarRealizacoes`.
     */
    realizacoesPreferidas?: string[];
    /**
     * Arquivo `definicoes-modulos.json` de cada realização, quando configurado no editor.
     * Sem ele, as definições vêm do pacote da realização instalado no projeto ou da cópia
     * mantida pelo delegua-lsp.
     */
    caminhosDefinicoesModulos?: { [realizacao: string]: string };
}

/** Tipos de Delégua que o núcleo conhece, para tipar chamadas a membros de bibliotecas. */
const TIPOS_CONHECIDOS = new Set(['texto', 'inteiro', 'número', 'lógico', 'vazio', 'qualquer', 'dicionário', 'vetor', 'módulo']);

/**
 * Tipo publicado em `definicoes-modulos.json` → tipo usado na análise. Tipos próprios das
 * realizações (`opaco:soquete`, `ponteiro`, classes de bibliotecas) viram `qualquer`;
 * `longo` vira `inteiro`. A documentação continua mostrando o tipo publicado.
 */
export function tipoDeBibliotecaParaAnalise(tipo: string | undefined): string {
    if (!tipo) {
        return 'qualquer';
    }
    if (tipo === 'longo') {
        return 'inteiro';
    }
    if (tipo.endsWith('[]')) {
        const elemento = tipoDeBibliotecaParaAnalise(tipo.slice(0, -2));
        return elemento === 'qualquer' ? 'vetor' : `${elemento}[]`;
    }
    return TIPOS_CONHECIDOS.has(tipo) ? tipo : 'qualquer';
}

/** Precedência entre realizações, quando o projeto declara mais de uma (ou nenhuma). */
export const PRECEDENCIA_REALIZACOES = ['llvm', 'cgd', 'node'];

/**
 * Ordena as realizações instaladas em `pacotes/`: primeiro as declaradas pelo
 * projeto, depois as demais; em cada grupo, pela precedência `llvm`, `cgd`,
 * `node`, e realizações desconhecidas por último, em ordem alfabética.
 * @param instaladas Diretórios encontrados em `pacotes/`.
 * @param declaradas Campo `realizacoes` do `pacoteca.jsonc` do projeto, se houver.
 */
export function ordenarRealizacoes(instaladas: string[], declaradas?: string[]): string[] {
    const posicao = (realizacao: string) => {
        const indice = PRECEDENCIA_REALIZACOES.indexOf(realizacao);
        return indice >= 0 ? indice : PRECEDENCIA_REALIZACOES.length;
    };
    const grupo = (realizacao: string) => (declaradas?.includes(realizacao) ? 0 : 1);
    return [...instaladas].sort((a, b) =>
        grupo(a) - grupo(b) || posicao(a) - posicao(b) || a.localeCompare(b)
    );
}

/** Lê `pacoteca.jsonc`, tolerando comentários e vírgulas finais. */
function lerManifesto(texto: string | undefined): any {
    if (texto === undefined) {
        return undefined;
    }
    try {
        return JSON.parse(removerComentariosJsonc(texto));
    } catch {
        return undefined;
    }
}

/**
 * Cache entre análises. Uma entrada só é reaproveitada se nenhum dos arquivos
 * lidos para produzi-la mudou de conteúdo.
 */
const cacheModulos = new Map<string, ModuloAnalisadoInterface>();

export function limparCacheModulos(): void {
    cacheModulos.clear();
}

export function criarContextoImportacao(ambiente: AmbienteLSPInterface): ContextoImportacaoInterface {
    return { ambiente, modulos: new Map(), emAnalise: new Set() };
}

/**
 * Converte uma URI `file://` em caminho de sistema de arquivos. Devolve
 * `undefined` para outros esquemas (ex.: `untitled:`), que não têm diretório
 * a partir do qual resolver importações relativas.
 */
export function uriParaCaminho(uri: string): string | undefined {
    if (!uri.startsWith('file://')) {
        return undefined;
    }
    let caminho = decodeURIComponent(uri.replace(/^file:\/\//, ''));
    // `file:///d:/x` → `d:/x`; `file:///home/x` → `/home/x`.
    if (/^\/[a-zA-Z]:/.test(caminho)) {
        caminho = caminho.slice(1);
    }
    return caminho;
}

export function ehCaminhoRelativo(caminho: string): boolean {
    return caminho.startsWith('./') || caminho.startsWith('../') ||
        caminho.startsWith('.\\') || caminho.startsWith('..\\');
}

/** Nome que pode ser um pacote da Pacoteca (ou uma biblioteca): sem barras nem extensão. */
export function ehNomePacote(caminho: string): boolean {
    return /^[a-z0-9][a-z0-9-]*$/i.test(caminho);
}

function removerComentariosJsonc(texto: string): string {
    let resultado = '';
    let emTexto = false;
    for (let i = 0; i < texto.length; i++) {
        const caractere = texto[i];
        if (emTexto) {
            resultado += caractere;
            if (caractere === '\\') {
                resultado += texto[++i] ?? '';
            } else if (caractere === '"') {
                emTexto = false;
            }
            continue;
        }
        if (caractere === '"') {
            emTexto = true;
            resultado += caractere;
        } else if (caractere === '/' && texto[i + 1] === '/') {
            while (i < texto.length && texto[i] !== '\n') i++;
            resultado += '\n';
        } else if (caractere === '/' && texto[i + 1] === '*') {
            i += 2;
            while (i < texto.length && !(texto[i] === '*' && texto[i + 1] === '/')) i++;
            i++;
        } else {
            resultado += caractere;
        }
    }
    // Vírgulas finais são aceitas em JSONC.
    return resultado.replace(/,(\s*[}\]])/g, '$1');
}

/**
 * Avaliador sintático de Delégua que resolve importações de arquivos
 * (`importar { a } de "./modulo"`, `importar tudo como m de "./modulo"`) e de
 * pacotes da Pacoteca (`importar { a } de "pacote"`), registrando os tipos dos
 * nomes importados. Importações que não são arquivos nem pacotes encontrados
 * (bibliotecas, como `json`) seguem o comportamento do núcleo.
 *
 * O acesso a arquivos passa por `AmbienteLSPInterface`, para que o mesmo
 * avaliador sirva ao servidor LSP e a outros consumidores (ex.: extensões web).
 */
export class AvaliadorSintaticoComImportacao extends AvaliadorSintatico {
    protected nomesImportados = new Set<string>();
    protected arquivosLidos = new Map<string, number>();
    /**
     * Funções, variáveis e constantes importadas de outros arquivos, pelo nome
     * usado no código. Não são tipos, e por isso não entram em
     * `tiposDefinidosEmCodigo`; servem à documentação e à definição.
     */
    protected declaracoesImportadas = new Map<string, Declaracao>();
    /**
     * Módulos de arquivos e pacotes pelo nome local que os representa no código:
     * `importar tudo como m de "pacote"` e `var m = importar("pacote")`.
     */
    protected modulosPorNomeLocal = new Map<string, ModuloAnalisadoInterface>();
    /** Realizações declaradas pelo projeto, por diretório de onde a busca partiu. */
    protected realizacoesPorDiretorio = new Map<string, string[] | undefined>();
    /**
     * Bibliotecas com definições publicadas pelas realizações, pelo nome local que as
     * representa: `importar tudo como r de "rede"` e `var rede = importar("rede")`.
     */
    protected bibliotecasPorNomeLocal = new Map<string, ModuloBibliotecaInterface>();

    constructor(
        protected readonly contexto: ContextoImportacaoInterface,
        protected readonly caminhoArquivo: string | undefined
    ) {
        super();
    }

    override async analisar(
        retornoLexador: any,
        hashArquivo: number
    ): Promise<RetornoAvaliadorSintaticoInterface<Declaracao>> {
        this.nomesImportados = new Set();
        this.arquivosLidos = new Map();
        this.declaracoesImportadas = new Map();
        this.modulosPorNomeLocal = new Map();
        this.bibliotecasPorNomeLocal = new Map();
        const retorno = await super.analisar(retornoLexador, hashArquivo);
        this.registrarVariaveisDeModulos(retorno.declaracoes);
        return retorno;
    }

    /**
     * `var m = importar("pacote")`: a variável passa a representar o módulo.
     * Percorre também corpos de funções, métodos e blocos.
     */
    protected registrarVariaveisDeModulos(declaracoes: Declaracao[]): void {
        const visitados = new Set<any>();
        const percorrer = (no: any, profundidade: number) => {
            if (!no || typeof no !== 'object' || visitados.has(no) || profundidade > 64) {
                return;
            }
            visitados.add(no);
            if (Array.isArray(no)) {
                for (const item of no) {
                    percorrer(item, profundidade + 1);
                }
                return;
            }
            if ((no instanceof Var || no instanceof Const) && (no.inicializador as any)?.moduloImportado) {
                this.modulosPorNomeLocal.set(no.simbolo.lexema, (no.inicializador as any).moduloImportado);
            }
            for (const [chave, valor] of Object.entries(no)) {
                // Módulos e declarações de outros arquivos não pertencem a este.
                if (chave === 'moduloImportado' || chave === 'bibliotecaImportada' || chave === 'simbolo' || chave === 'documentacao') {
                    continue;
                }
                if (valor && typeof valor === 'object') {
                    percorrer(valor, profundidade + 1);
                }
            }
        };
        percorrer(declaracoes, 0);
    }

    /** Módulos de arquivos e pacotes, pelo nome local que os representa no código. */
    obterModulosImportados(): { [nomeLocal: string]: ModuloAnalisadoInterface } {
        return Object.fromEntries(this.modulosPorNomeLocal);
    }

    /** Bibliotecas com definições publicadas, pelo nome local que as representa no código. */
    obterBibliotecasImportadas(): { [nomeLocal: string]: ModuloBibliotecaInterface } {
        return Object.fromEntries(this.bibliotecasPorNomeLocal);
    }

    /**
     * Biblioteca `nome` nas definições publicadas pelas realizações: as declaradas pelo projeto
     * (`realizacoes` do `pacoteca.jsonc`) em ordem de precedência ou, sem declaração, todas
     * (`llvm`, `cgd`, `node`). Vale a primeira realização que tem o módulo.
     */
    protected async localizarBiblioteca(nome: string): Promise<ModuloBibliotecaInterface | undefined> {
        if (!ehNomePacote(nome)) {
            return undefined;
        }
        const { ambiente } = this.contexto;
        const diretorio = this.caminhoArquivo ? ambiente.caminhos.dirname(this.caminhoArquivo) : undefined;
        const declaradas = this.contexto.realizacoesPreferidas ??
            (diretorio ? await this.realizacoesDeclaradas(diretorio) : undefined);
        const realizacoes = declaradas?.length ? ordenarRealizacoes(declaradas, declaradas) : PRECEDENCIA_REALIZACOES;
        return await localizarModuloBiblioteca(
            ambiente,
            diretorio,
            nome,
            realizacoes,
            this.contexto.caminhosDefinicoesModulos
        );
    }

    /** `var rede = importar("rede")`: a variável passa a representar a biblioteca. */
    protected override async declaracaoDeVariaveis(): Promise<Var[]> {
        const variaveis = await super.declaracaoDeVariaveis();
        this.registrarBibliotecasDeDeclaracoes(variaveis);
        return variaveis;
    }

    override async declaracaoDeConstantes(): Promise<Const[]> {
        const constantes = await super.declaracaoDeConstantes();
        this.registrarBibliotecasDeDeclaracoes(constantes);
        return constantes;
    }

    private registrarBibliotecasDeDeclaracoes(declaracoes: (Var | Const)[]): void {
        for (const declaracao of declaracoes ?? []) {
            const biblioteca = (declaracao?.inicializador as any)?.bibliotecaImportada;
            if (biblioteca && declaracao.simbolo?.lexema) {
                this.bibliotecasPorNomeLocal.set(declaracao.simbolo.lexema, biblioteca);
            }
        }
    }

    /** `rede.codificarComponenteUrl(...)`: a chamada recebe o tipo de retorno publicado. */
    override async finalizarChamada(entidadeChamada: any, tipoPrimitiva?: string): Promise<Chamada> {
        const chamada = await super.finalizarChamada(entidadeChamada, tipoPrimitiva);
        const entidade: any = chamada.entidadeChamada;
        const nomeLocal = entidade?.objeto?.simbolo?.lexema;
        const nomeMembro = entidade?.nomeMetodo ?? entidade?.simbolo?.lexema;
        const biblioteca = nomeLocal ? this.bibliotecasPorNomeLocal.get(nomeLocal) : undefined;
        const membro = biblioteca && nomeMembro && Object.prototype.hasOwnProperty.call(biblioteca.definicao.membros, nomeMembro)
            ? biblioteca.definicao.membros[nomeMembro]
            : undefined;
        if (membro && !membro.ehValor) {
            const tipo = tipoDeBibliotecaParaAnalise(membro.tipoRetorno);
            if ('tipoRetornoMetodo' in entidade) {
                entidade.tipoRetornoMetodo = tipo;
            }
            chamada.tipo = tipo;
        }
        return chamada;
    }

    /**
     * `importar("caminho")` como expressão: arquivos e pacotes são resolvidos como
     * em `importar { ... } de "caminho"`, e o valor tem tipo `módulo`. Bibliotecas
     * (ex.: `importar("json")`) com definições publicadas pelas realizações também têm
     * tipo `módulo`; as demais seguem o comportamento do núcleo.
     */
    override async construtoImportar(): Promise<any> {
        const construto: any = await super.construtoImportar();
        const caminho = construto?.caminho;
        if (!(caminho instanceof Literal) || typeof caminho.valor !== 'string') {
            return construto;
        }
        const simboloReferencia = {
            lexema: caminho.valor,
            linha: Number(caminho.linha),
            hashArquivo: caminho.hashArquivo,
        } as SimboloInterface;
        try {
            const modulo = await this.resolverModulo(caminho.valor, simboloReferencia);
            if (modulo) {
                construto.tipo = 'módulo';
                construto.moduloImportado = modulo;
            } else if (this.ehImportacaoDeBiblioteca(caminho.valor)) {
                const biblioteca = await this.localizarBiblioteca(caminho.valor);
                if (biblioteca) {
                    construto.tipo = 'módulo';
                    construto.bibliotecaImportada = biblioteca;
                }
            }
        } catch (erro: any) {
            this.erros.push(erro);
        }
        return construto;
    }

    /** Arquivos lidos para resolver as importações, com o hash de cada conteúdo. */
    obterArquivosLidos(): Map<string, number> {
        return this.arquivosLidos;
    }

    obterNomesImportados(): Set<string> {
        return this.nomesImportados;
    }

    /** Funções, variáveis e constantes importadas de outros arquivos. */
    obterDeclaracoesImportadas(): Declaracao[] {
        return Array.from(this.declaracoesImportadas.values());
    }

    override async declaracaoImportar(): Promise<Importar> {
        const importar = await super.declaracaoImportar();
        const simbolos: SimboloInterface[] = importar.simboloTudo
            ? [importar.simboloTudo]
            : importar.elementosImportacao;
        for (const simbolo of simbolos) {
            this.nomesImportados.add(simbolo.lexema);
        }

        const caminhoTexto = String(importar.caminho?.valor ?? '');
        const simboloReferencia = simbolos[0] ?? ({
            lexema: caminhoTexto,
            linha: importar.linha,
            hashArquivo: importar.hashArquivo,
        } as SimboloInterface);

        let modulo: ModuloAnalisadoInterface | undefined;
        try {
            modulo = await this.resolverModulo(caminhoTexto, simboloReferencia);
        } catch (erro: any) {
            // Os nomes já foram declarados como `qualquer` pelo núcleo: o restante
            // do arquivo é analisado sem erros em cascata.
            this.erros.push(erro);
            return importar;
        }

        if (modulo) {
            if (importar.simboloTudo) {
                this.modulosPorNomeLocal.set(importar.simboloTudo.lexema, modulo);
            }
            this.registrarModulo(importar, modulo);
        } else if (this.ehImportacaoDeBiblioteca(caminhoTexto)) {
            const biblioteca = importar.simboloTudo ? await this.localizarBiblioteca(caminhoTexto) : undefined;
            if (biblioteca) {
                this.bibliotecasPorNomeLocal.set(importar.simboloTudo!.lexema, biblioteca);
            }
            this.aoImportarBiblioteca(importar, caminhoTexto);
        }
        return importar;
    }

    /**
     * Caminho que não é arquivo `.delegua` nem caminho relativo. Se não houver
     * pacote da Pacoteca com esse nome, é uma biblioteca (ex.: `json`).
     */
    protected ehImportacaoDeBiblioteca(caminhoTexto: string): boolean {
        return !ehCaminhoRelativo(caminhoTexto) && !caminhoTexto.endsWith('.delegua');
    }

    /**
     * Chamado quando a importação é de uma biblioteca resolvida em tempo de
     * execução. Subclasses podem registrar os tipos que a biblioteca oferece.
     */
    protected aoImportarBiblioteca(_importar: Importar, _caminhoTexto: string): void {
        // Sem informações de bibliotecas: os nomes seguem como declarados pelo núcleo.
    }

    /**
     * Cria o avaliador de um módulo importado. Subclasses devolvem uma instância
     * de si mesmas, para que os módulos sejam analisados com as mesmas regras.
     */
    protected criarAvaliadorModulo(caminhoAbsoluto: string): AvaliadorSintaticoComImportacao {
        return new AvaliadorSintaticoComImportacao(this.contexto, caminhoAbsoluto);
    }

    /**
     * Resolve e analisa o módulo. Devolve `undefined` quando o caminho é uma
     * biblioteca (não é arquivo nem pacote encontrado) ou quando a importação é
     * circular; lança erro localizado quando um arquivo esperado não existe.
     */
    protected async resolverModulo(
        caminhoTexto: string,
        simboloReferencia: SimboloInterface
    ): Promise<ModuloAnalisadoInterface | undefined> {
        if (!this.caminhoArquivo) {
            return undefined;
        }
        const { caminhos } = this.contexto.ambiente;
        const diretorio = caminhos.dirname(this.caminhoArquivo);

        let caminhoAbsoluto: string | undefined;
        if (ehCaminhoRelativo(caminhoTexto) || caminhoTexto.endsWith('.delegua')) {
            const comExtensao = caminhoTexto.endsWith('.delegua') ? caminhoTexto : `${caminhoTexto}.delegua`;
            caminhoAbsoluto = caminhos.normalizar(caminhos.resolver(diretorio, comExtensao));
        } else if (ehNomePacote(caminhoTexto)) {
            caminhoAbsoluto = await this.localizarPacote(caminhoTexto, diretorio);
            if (!caminhoAbsoluto) {
                // Biblioteca (ex.: `json`), resolvida em tempo de execução.
                return undefined;
            }
        } else {
            return undefined;
        }

        return await this.analisarModulo(caminhoAbsoluto, caminhoTexto, simboloReferencia);
    }

    /**
     * Realizações declaradas no `pacoteca.jsonc` mais próximo, subindo a partir
     * do diretório. Dentro de um pacote instalado, é o manifesto do próprio pacote.
     */
    protected async realizacoesDeclaradas(diretorioInicial: string): Promise<string[] | undefined> {
        if (this.realizacoesPorDiretorio.has(diretorioInicial)) {
            return this.realizacoesPorDiretorio.get(diretorioInicial);
        }
        const { caminhos, sistemaArquivos } = this.contexto.ambiente;
        let encontradas: string[] | undefined;
        let diretorio = diretorioInicial;
        for (let nivel = 0; nivel < 64; nivel++) {
            const manifesto = lerManifesto(await sistemaArquivos.lerArquivoTexto(caminhos.juntar(diretorio, 'pacoteca.jsonc')));
            if (manifesto) {
                const realizacoes = manifesto.realizacoes;
                encontradas = Array.isArray(realizacoes) ? realizacoes.filter((r: unknown) => typeof r === 'string') : undefined;
                break;
            }
            const pai = caminhos.dirname(diretorio);
            if (!pai || pai === diretorio) {
                break;
            }
            diretorio = pai;
        }
        this.realizacoesPorDiretorio.set(diretorioInicial, encontradas);
        return encontradas;
    }

    /**
     * Procura `pacotes/<realização>/<nome>/pacoteca.jsonc` subindo a partir do
     * diretório do arquivo, e devolve o ponto de entrada do pacote
     * (`pontoDeEntrada`, ou `<nome>.delegua`). Quando o pacote está instalado
     * para mais de uma realização, vale a ordem de `ordenarRealizacoes` (ou
     * `realizacoesPreferidas` do contexto).
     */
    protected async localizarPacote(nome: string, diretorioInicial: string): Promise<string | undefined> {
        const { caminhos, sistemaArquivos } = this.contexto.ambiente;
        const declaradas = this.contexto.realizacoesPreferidas ?? await this.realizacoesDeclaradas(diretorioInicial);
        let diretorio = diretorioInicial;
        for (let nivel = 0; nivel < 64; nivel++) {
            const diretorioPacotes = caminhos.juntar(diretorio, 'pacotes');
            const instaladas = (await sistemaArquivos.listarDiretorio(diretorioPacotes))
                .filter((entrada) => entrada.ehDiretorio)
                .map((entrada) => entrada.nome);
            for (const realizacao of ordenarRealizacoes(instaladas, declaradas)) {
                const diretorioPacote = caminhos.juntar(diretorioPacotes, realizacao, nome);
                const textoManifesto = await sistemaArquivos.lerArquivoTexto(caminhos.juntar(diretorioPacote, 'pacoteca.jsonc'));
                if (textoManifesto === undefined) {
                    continue;
                }
                // Manifesto inválido: usa o ponto de entrada padrão.
                let pontoDeEntrada = `${nome}.delegua`;
                const declarado = lerManifesto(textoManifesto)?.pontoDeEntrada;
                if (typeof declarado === 'string' && declarado.endsWith('.delegua') &&
                    !declarado.split(/[\\/]/).includes('..')) {
                    pontoDeEntrada = declarado;
                }
                return caminhos.normalizar(caminhos.juntar(diretorioPacote, pontoDeEntrada));
            }
            const pai = caminhos.dirname(diretorio);
            if (!pai || pai === diretorio) {
                break;
            }
            diretorio = pai;
        }
        return undefined;
    }

    protected async analisarModulo(
        caminhoAbsoluto: string,
        caminhoTexto: string,
        simboloReferencia: SimboloInterface
    ): Promise<ModuloAnalisadoInterface | undefined> {
        const { modulos, emAnalise, ambiente } = this.contexto;

        if (emAnalise.has(caminhoAbsoluto)) {
            // Importação circular: os nomes seguem como `qualquer`.
            return undefined;
        }

        const jaAnalisado = modulos.get(caminhoAbsoluto);
        if (jaAnalisado) {
            this.acumularArquivosLidos(jaAnalisado);
            return jaAnalisado;
        }

        const emCache = cacheModulos.get(caminhoAbsoluto);
        if (emCache && await this.cacheValido(emCache)) {
            modulos.set(caminhoAbsoluto, emCache);
            this.acumularArquivosLidos(emCache);
            return emCache;
        }

        const texto = await ambiente.sistemaArquivos.lerArquivoTexto(caminhoAbsoluto);
        if (texto === undefined) {
            throw this.erro(
                simboloReferencia,
                `Não foi possível importar '${caminhoTexto}': arquivo '${caminhoAbsoluto}' não encontrado.`
            );
        }

        // O hash de cada módulo vem do caminho absoluto: o mesmo arquivo tem o
        // mesmo hash qualquer que seja o texto usado para importá-lo.
        const hashModulo = cyrb53(caminhoAbsoluto);
        const linhas = texto.replace(/\r\n/g, '\n').split('\n').map((linha) => linha + '\0');
        const retornoLexador = new Lexador().mapear(linhas, hashModulo);
        if (retornoLexador.erros.length > 0) {
            throw this.erro(
                simboloReferencia,
                `Erros encontrados ao importar '${caminhoTexto}': ${retornoLexador.erros.map((e: any) => e.mensagem).join('; ')}`
            );
        }

        emAnalise.add(caminhoAbsoluto);
        let modulo: ModuloAnalisadoInterface;
        try {
            const avaliadorModulo = this.criarAvaliadorModulo(caminhoAbsoluto);
            const retorno = await avaliadorModulo.analisar(retornoLexador, hashModulo);

            for (const declaracao of retorno.declaracoes) {
                (declaracao as any).caminhoArquivoDefinicao = caminhoAbsoluto;
            }

            const classes: { [nome: string]: Classe } = {};
            for (const [nome, declaracao] of Object.entries(avaliadorModulo.tiposDefinidosEmCodigo)) {
                if (declaracao instanceof Classe) {
                    classes[nome] = declaracao;
                }
            }

            const arquivosLidos = new Map(avaliadorModulo.obterArquivosLidos());
            arquivosLidos.set(caminhoAbsoluto, cyrb53(texto));

            modulo = {
                caminhoAbsoluto,
                declaracoes: retorno.declaracoes,
                classes,
                nomesImportados: avaliadorModulo.obterNomesImportados(),
                arquivosLidos,
            };
        } finally {
            emAnalise.delete(caminhoAbsoluto);
        }

        modulos.set(caminhoAbsoluto, modulo);
        cacheModulos.set(caminhoAbsoluto, modulo);
        this.acumularArquivosLidos(modulo);
        return modulo;
    }

    protected async cacheValido(modulo: ModuloAnalisadoInterface): Promise<boolean> {
        for (const [caminho, hash] of modulo.arquivosLidos) {
            const texto = await this.contexto.ambiente.sistemaArquivos.lerArquivoTexto(caminho);
            if (texto === undefined || cyrb53(texto) !== hash) {
                return false;
            }
        }
        return true;
    }

    protected acumularArquivosLidos(modulo: ModuloAnalisadoInterface): void {
        for (const [caminho, hash] of modulo.arquivosLidos) {
            this.arquivosLidos.set(caminho, hash);
        }
    }

    protected registrarModulo(importar: Importar, modulo: ModuloAnalisadoInterface): void {
        // Classes do módulo (inclusive superclasses que ele importou) ficam
        // visíveis para a inferência de membros.
        for (const [nome, classe] of Object.entries(modulo.classes)) {
            if (!(nome in this.tiposDefinidosEmCodigo)) {
                this.tiposDefinidosEmCodigo[nome] = classe;
            }
        }

        if (importar.simboloTudo) {
            // `tudo como m` já foi declarado como módulo pelo núcleo.
            return;
        }

        for (const simbolo of importar.elementosImportacao) {
            const declaracao = this.localizarDeclaracao(modulo, simbolo.lexema);
            if (declaracao === undefined) {
                if (!modulo.nomesImportados.has(simbolo.lexema)) {
                    this.erros.push(
                        this.erro(simbolo, `O elemento '${simbolo.lexema}' não foi encontrado no módulo importado.`)
                    );
                }
                continue;
            }
            this.registrarNomeImportado(simbolo, declaracao);
        }
    }

    protected localizarDeclaracao(modulo: ModuloAnalisadoInterface, nome: string): Declaracao | undefined {
        for (const declaracao of modulo.declaracoes) {
            if (
                (declaracao instanceof Classe ||
                    declaracao instanceof InterfaceDeclaracao ||
                    declaracao instanceof FuncaoDeclaracao ||
                    declaracao instanceof Var ||
                    declaracao instanceof Const) &&
                declaracao.simbolo?.lexema === nome
            ) {
                return declaracao;
            }
        }
        return undefined;
    }

    protected registrarNomeImportado(simbolo: SimboloInterface, declaracao: Declaracao): void {
        const nome = simbolo.lexema;
        let tipo = 'qualquer';
        if (declaracao instanceof Classe) {
            this.tiposDefinidosEmCodigo[nome] = declaracao;
            tipo = nome;
        } else if (declaracao instanceof InterfaceDeclaracao) {
            this.tiposDefinidosEmCodigo[nome] = declaracao;
            this.interfacesDeclaradas[nome] = declaracao;
            tipo = nome;
        } else if (declaracao instanceof FuncaoDeclaracao) {
            tipo = declaracao.tipo || 'qualquer';
            this.pilhaEscopos.registrarReferenciaFuncao(nome, declaracao);
            this.declaracoesImportadas.set(nome, declaracao);
        } else if (declaracao instanceof Var || declaracao instanceof Const) {
            tipo = declaracao.tipo || 'qualquer';
            this.declaracoesImportadas.set(nome, declaracao);
        }

        this.pilhaEscopos.definirInformacoesVariavel(nome, new InformacaoElementoSintatico(nome, tipo));
    }
}
