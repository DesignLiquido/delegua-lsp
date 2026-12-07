import { Classe, Const, Declaracao, FuncaoDeclaracao, InterfaceDeclaracao, Var } from '@designliquido/delegua/declaracoes';

import { ModuloImportadoInterface, ResultadoAnaliseInterface } from '../interfaces/resultado-analise-interface';

/** Declarações de um módulo que podem ser usadas por quem o importa. */
export function membrosDoModulo(modulo: ModuloImportadoInterface): Declaracao[] {
    return modulo.declaracoes.filter(
        (declaracao) =>
            (declaracao instanceof Classe ||
                declaracao instanceof InterfaceDeclaracao ||
                declaracao instanceof FuncaoDeclaracao ||
                declaracao instanceof Var ||
                declaracao instanceof Const) &&
            Boolean((declaracao as any).simbolo?.lexema)
    );
}

/**
 * Módulo do receptor de um acesso a membro (`m.membro`), quando `m` é o nome local
 * de um módulo de arquivo ou pacote.
 * @param resultado Resultado da análise do documento.
 * @param textoAntesMembro Texto da linha até o início do nome do membro (ou até o cursor, após o `.`).
 */
export function moduloDoReceptor(
    resultado: ResultadoAnaliseInterface | undefined,
    textoAntesMembro: string
): ModuloImportadoInterface | undefined {
    const modulos = resultado?.modulosImportados;
    if (!modulos) {
        return undefined;
    }
    const correspondencia = textoAntesMembro.match(/(^|[^_a-zA-Z0-9.])([_a-zA-Z][_a-zA-Z0-9]*)\s*\.\s*$/);
    if (!correspondencia) {
        return undefined;
    }
    return Object.prototype.hasOwnProperty.call(modulos, correspondencia[2]) ? modulos[correspondencia[2]] : undefined;
}

/** Membro `palavra` do módulo do receptor, se houver. */
export function localizarMembroModulo(
    resultado: ResultadoAnaliseInterface | undefined,
    textoAntesMembro: string,
    palavra: string
): Declaracao | undefined {
    const modulo = moduloDoReceptor(resultado, textoAntesMembro);
    return modulo && membrosDoModulo(modulo).find((declaracao) => (declaracao as any).simbolo.lexema === palavra);
}
