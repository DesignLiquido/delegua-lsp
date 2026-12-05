import { AnalisadorSemantico } from '@designliquido/delegua/analisador-semantico';
import { Declaracao } from '@designliquido/delegua/declaracoes';
import { RetornoAnalisadorSemanticoInterface } from '@designliquido/delegua/interfaces/retornos';

// Símbolo usado apenas para marcar os nomes como conhecidos pelo analisador:
// a verificação de variáveis só testa se `this.funcoes[nome]` existe.
const simboloConhecido = { valor: {} } as any;

/** Nomes que o módulo `testes` oferece em tempo de execução. */
export const NOMES_MODULO_TESTES = [
    'grupo',
    'teste',
    'lancarErro',
    'afirmar',
    'antesDeCada',
    'antesDeTodos',
    'depoisDeCada',
    'depoisDeTodos',
];

/**
 * Analisador semântico para arquivos `.teste.delegua`. Pré-declara os nomes
 * do módulo `testes` para evitar falsos positivos de "Variável não definida".
 */
export class AnalisadorSemanticoTestes extends AnalisadorSemantico {
    override async analisar(declaracoes: Declaracao[]): Promise<RetornoAnalisadorSemanticoInterface> {
        // `analisar()` não reinicia `this.funcoes`: os valores valem durante toda a análise.
        for (const nome of NOMES_MODULO_TESTES) {
            this.funcoes[nome] = simboloConhecido;
        }
        return super.analisar(declaracoes);
    }
}
