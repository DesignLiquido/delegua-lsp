import { Classe, Declaracao, FuncaoDeclaracao } from '@designliquido/delegua/declaracoes';
import { lerMetadadosClasse, lerMetadadosMetodo } from '@designliquido/delegua/ffi';

import { ResultadoAnaliseInterface } from '../interfaces/resultado-analise-interface';
import { membrosDoModulo } from './membros-modulos';

/** Origem nativa de uma classe estrangeira (`@definicao(biblioteca=..., prefixo=...)`) ou de um de seus métodos. */
export interface OrigemNativaInterface {
    biblioteca: string;
    prefixo: string;
    /** Símbolo C do método: `@definicao(simbolo=...)` no método, ou `prefixo + nome`. */
    simbolo?: string;
}

/** Biblioteca e prefixo de uma `classe estrangeira` com `@definicao`. */
export function origemNativaClasse(classe: Classe): OrigemNativaInterface | undefined {
    if (!classe?.estrangeira) {
        return undefined;
    }
    const metadados = lerMetadadosClasse(classe.decoradores || []);
    return metadados ? { biblioteca: metadados.biblioteca, prefixo: metadados.prefixo } : undefined;
}

/** Biblioteca, prefixo e símbolo C de um método de `classe estrangeira`. */
export function origemNativaMetodo(classe: Classe, metodo: FuncaoDeclaracao): OrigemNativaInterface | undefined {
    const origem = origemNativaClasse(classe);
    if (!origem) {
        return undefined;
    }
    const { simbolo } = lerMetadadosMetodo(metodo.decoradores || [], metodo.simbolo.lexema, origem.prefixo);
    return { ...origem, simbolo };
}

/** Texto (Markdown) que descreve a origem nativa, para documentação. */
export function descreverOrigemNativa(origem: OrigemNativaInterface): string {
    if (origem.simbolo) {
        return `Função nativa \`${origem.simbolo}\`, da biblioteca \`${origem.biblioteca}\`.`;
    }
    const prefixo = origem.prefixo ? `, com prefixo \`${origem.prefixo}\`` : '';
    return `Classe estrangeira da biblioteca nativa \`${origem.biblioteca}\`${prefixo}.`;
}

function classePorNome(declaracoes: Declaracao[], nome: string): Classe | undefined {
    return declaracoes.find((declaracao) => declaracao instanceof Classe && declaracao.simbolo?.lexema === nome) as
        | Classe
        | undefined;
}

/**
 * Método `palavra` de uma classe estrangeira usada como receptor: `Nativo.dobro`, com `Nativo`
 * declarada no documento ou importada, ou `m.Nativo.dobro`, com `m` um módulo de arquivo ou pacote.
 * @param textoAntesMembro Texto da linha até o início do nome do método.
 */
export function localizarMetodoEstrangeiro(
    resultado: ResultadoAnaliseInterface | undefined,
    textoAntesMembro: string,
    palavra: string
): { classe: Classe; metodo: FuncaoDeclaracao; origem: OrigemNativaInterface } | undefined {
    if (!resultado) {
        return undefined;
    }
    const correspondencia = textoAntesMembro.match(
        /(?:^|[^_a-zA-Z0-9.])(?:([_a-zA-Z][_a-zA-Z0-9]*)\s*\.\s*)?([_a-zA-Z][_a-zA-Z0-9]*)\s*\.\s*$/
    );
    if (!correspondencia) {
        return undefined;
    }
    const [, nomeModulo, nomeClasse] = correspondencia;
    let classe: Classe | undefined;
    if (nomeModulo) {
        const modulos = resultado.modulosImportados;
        const modulo = modulos && Object.prototype.hasOwnProperty.call(modulos, nomeModulo) ? modulos[nomeModulo] : undefined;
        classe = modulo && classePorNome(membrosDoModulo(modulo), nomeClasse);
    } else {
        classe = classePorNome(
            [...(resultado.avaliadorSintatico?.declaracoes || []), ...(resultado.declaracoesPreCarregadas || [])],
            nomeClasse
        );
    }
    const metodo = classe?.metodos.find((candidato) => candidato.simbolo.lexema === palavra);
    const origem = classe && metodo ? origemNativaMetodo(classe, metodo) : undefined;
    return classe && metodo && origem ? { classe, metodo, origem } : undefined;
}
