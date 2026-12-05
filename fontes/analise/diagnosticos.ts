import { Declaracao } from '@designliquido/delegua/declaracoes';
import { Diagnostic, DiagnosticSeverity, DiagnosticTag, Range } from 'vscode-languageserver-types';

/**
 * Severidades do núcleo (`DiagnosticoSeveridade`: ERRO = 0, AVISO = 1,
 * INFORMACAO = 2, SUGESTAO = 3) para severidades LSP.
 */
export const mapaSeveridadeDiagnosticos: Record<number, DiagnosticSeverity> = {
    0: DiagnosticSeverity.Error,
    1: DiagnosticSeverity.Warning,
    2: DiagnosticSeverity.Information,
    3: DiagnosticSeverity.Hint,
};

export const CODIGO_VARIAVEL_NAO_UTILIZADA = 'SEMANTICO_VARIAVEL_NAO_UTILIZADA';

/**
 * Indica se o diagnóstico semântico aponta um nome declarado e não usado.
 * O teste pela mensagem cobre versões do núcleo em que o código de
 * diagnóstico desse aviso ainda é inferido como genérico.
 */
export function ehDiagnosticoNaoUtilizado(diagnostico: any): boolean {
    return diagnostico?.codigoDiagnostico === CODIGO_VARIAVEL_NAO_UTILIZADA ||
        /foi declarada mas nunca usada/.test(String(diagnostico?.mensagem ?? ''));
}

/**
 * Indica se o diagnóstico pertence a outro arquivo (por exemplo, a um módulo
 * importado), caso em que não deve ser mostrado no documento atual. Sem o
 * hash do documento, nenhum diagnóstico é descartado.
 */
export function pertenceAOutroArquivo(hashDiagnostico: unknown, hashArquivo?: number): boolean {
    return typeof hashArquivo === 'number' &&
        typeof hashDiagnostico === 'number' &&
        hashDiagnostico >= 0 &&
        hashDiagnostico !== hashArquivo;
}

/**
 * Intervalo de um diagnóstico. Usa as colunas quando o núcleo as informa;
 * do contrário, cobre a linha a partir do primeiro caractere não branco.
 * Linha ausente ou inválida aponta para o início do documento, para que o
 * diagnóstico não seja descartado.
 *
 * As colunas seguem o formato de `Simbolo` no núcleo: começam em 1 e o fim é
 * inclusivo. Em LSP, começam em 0 e o fim é exclusivo.
 */
export function calcularIntervalo(
    linha: unknown,
    colunaInicio: unknown,
    colunaFim: unknown,
    linhas: string[]
): Range {
    const linhaNumerica = Number(linha);
    const numeroLinha = Number.isFinite(linhaNumerica) && linhaNumerica >= 1
        ? Math.min(linhaNumerica - 1, Math.max(0, linhas.length - 1))
        : 0;
    const textoLinha = (linhas[numeroLinha] ?? '').replace(/\r$/, '');

    if (typeof colunaInicio === 'number' && typeof colunaFim === 'number' && colunaInicio >= 1 && colunaFim >= colunaInicio) {
        return {
            start: { line: numeroLinha, character: colunaInicio - 1 },
            end: { line: numeroLinha, character: colunaFim },
        };
    }

    const primeiroCaractere = Math.max(0, textoLinha.search(/\S/));
    return {
        start: { line: numeroLinha, character: primeiroCaractere },
        end: { line: numeroLinha, character: textoLinha.length },
    };
}

export function formatarDiagnosticosAvaliacaoSintatica(
    erros: any[],
    linhas: string[],
    hashArquivo?: number
): Diagnostic[] {
    const diagnosticos: Diagnostic[] = [];
    const temLocalizacao = (erro: any) => Number(erro?.simbolo?.linha ?? erro?.linha) >= 1;
    // Um erro sem localização costuma ser cascata de outro erro localizado.
    // Só é mostrado (no início do documento) quando é o único sinal de problema.
    const existeErroLocalizado = erros.some(temLocalizacao);
    for (const erro of erros) {
        if (!erro) {
            continue;
        }
        if (existeErroLocalizado && !temLocalizacao(erro)) {
            continue;
        }
        if (pertenceAOutroArquivo(erro.simbolo?.hashArquivo ?? erro.hashArquivo, hashArquivo)) {
            continue;
        }
        const diagnostico: Diagnostic = {
            range: calcularIntervalo(
                erro.simbolo?.linha ?? erro.linha,
                erro.simbolo?.colunaInicio,
                erro.simbolo?.colunaFim,
                linhas
            ),
            message: String(erro.message),
            severity: DiagnosticSeverity.Error,
            source: 'delegua',
        };
        if (erro.codigoDiagnostico) {
            diagnostico.code = erro.codigoDiagnostico;
        }
        diagnosticos.push(diagnostico);
    }
    return diagnosticos;
}

export function formatarDiagnosticosAnaliseSemantica(
    diagnosticosSemanticos: any[],
    linhas: string[],
    hashArquivo?: number
): Diagnostic[] {
    const diagnosticos: Diagnostic[] = [];
    for (const diag of diagnosticosSemanticos) {
        if (!diag) {
            continue;
        }
        if (pertenceAOutroArquivo(diag.hashArquivo ?? diag.simbolo?.hashArquivo, hashArquivo)) {
            continue;
        }
        const diagnostico: Diagnostic = {
            range: calcularIntervalo(
                diag.linha ?? diag.simbolo?.linha,
                diag.colunaInicio ?? diag.simbolo?.colunaInicio,
                diag.colunaFim ?? diag.simbolo?.colunaFim,
                linhas
            ),
            message: String(diag.mensagem || diag.message || 'Erro semântico'),
            severity: mapaSeveridadeDiagnosticos[diag.severidade] ?? DiagnosticSeverity.Warning,
            source: 'delegua',
        };
        if (diag.codigoDiagnostico) {
            diagnostico.code = diag.codigoDiagnostico;
        }
        if (ehDiagnosticoNaoUtilizado(diag)) {
            diagnostico.tags = [DiagnosticTag.Unnecessary];
        }
        diagnosticos.push(diagnostico);
    }
    return diagnosticos;
}

/**
 * Intervalos de linhas (1-based, fim exclusivo) das declarações de nível
 * superior que contêm erros sintáticos. Uma declaração com erro some da
 * árvore, e a análise semântica do seu entorno produz falsos positivos em
 * cascata: esses intervalos delimitam onde suprimi-los.
 */
export function calcularIntervalosComErroSintatico(
    erros: any[],
    declaracoes: Declaracao[]
): Array<[number, number]> {
    const iniciosDeclaracoes = declaracoes
        .map((declaracao: any) => Number(declaracao?.linha))
        .filter((linha) => Number.isFinite(linha) && linha > 0)
        .sort((a, b) => a - b);

    const intervalos: Array<[number, number]> = [];
    for (const erro of erros) {
        const linhaErro = Number(erro?.simbolo?.linha ?? erro?.linha);
        if (!Number.isFinite(linhaErro)) {
            continue;
        }
        let inicio = 1;
        let fim = Number.POSITIVE_INFINITY;
        for (const linhaDeclaracao of iniciosDeclaracoes) {
            if (linhaDeclaracao <= linhaErro) {
                inicio = linhaDeclaracao;
            } else {
                fim = linhaDeclaracao;
                break;
            }
        }
        intervalos.push([inicio, fim]);
    }
    return intervalos;
}

/**
 * Filtra diagnósticos semânticos quando há erros sintáticos: remove os que
 * caem em declarações com erro e os avisos de nome não usado, pois o uso pode
 * estar justamente no trecho que não foi analisado.
 */
export function filtrarDiagnosticosSemanticosAposErroSintatico(
    diagnosticosSemanticos: any[],
    intervalosComErro: Array<[number, number]>
): any[] {
    return diagnosticosSemanticos.filter((diag) => {
        if (ehDiagnosticoNaoUtilizado(diag)) {
            return false;
        }
        const linha = Number(diag?.linha ?? diag?.simbolo?.linha);
        return !intervalosComErro.some(([inicio, fim]) => linha >= inicio && linha < fim);
    });
}

