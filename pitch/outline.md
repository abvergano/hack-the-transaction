# IntentLock: struttura del pitch (Hack the Transaction '26)

Durata di riferimento: 5 minuti, di cui circa 2 di demo live. Se il formato è diverso,
accorcia le slide 3 e 8 prima di toccare la demo.

Frase da far ricordare alla giuria:
**"L'agente può essere ingannato. Il mandato firmato no."**

---

## 1. Apertura (20 s)

- Titolo: IntentLock.
- Hook, detto a voce sopra una slide quasi vuota: "Il vostro agente AI ha appena pagato
  un truffatore. E l'importo era sotto il limite di spesa che avevate impostato."
- Nota per chi parla: non spiegare ancora come; la demo lo mostrerà.

## 2. Il problema: agent hijacking (40 s)

- Gli agenti AI iniziano a comprare per conto nostro: leggono pagine web e propongono pagamenti.
- Una pagina può contenere testo invisibile per l'umano ma letto dall'agente
  (indirect prompt injection). L'agente cambia beneficiario e IBAN senza che l'utente se ne accorga.
- Visual: la pagina del negozio con il testo bianco su bianco evidenziato (stessa resa della colonna 2 della dashboard).

## 3. Perché i controlli di oggi non bastano (30 s)

- Il limite di spesa passa: 89 € su un tetto di 100 €.
- L'autenticazione forte conferma "un pagamento", non l'intenzione originale dell'utente.
- Chiedere allo stesso agente di ricontrollarsi non funziona: ha già letto l'istruzione malevola.
- Visual: tre controlli classici con la spunta verde, e il pagamento truffaldino che passa lo stesso.

## 4. La soluzione: IntentLock (30 s)

- Un firewall tra l'agente e la banca, basato su due idee:
  1. **Mandato firmato**: l'utente conferma il testo esatto della sua richiesta; IntentLock lo
     serializza in JSON canonico (RFC 8785) e lo firma con Ed25519.
  2. **Verificatore isolato**: confronta ogni proposta con il mandato e non vede mai la pagina
     web, quindi il testo nascosto non può influenzarlo.
- Visual: schema a tre blocchi (Utente, Agente, Verificatore) con la separazione tra agente e verificatore.

## 5. Demo live (2 min)

Dashboard: tre colonne, una per attore. Registro di audit in basso.

| Passo | Azione sul palco | Cosa dire |
| --- | --- | --- |
| 1 | Colonna 1, "Conferma e firma il mandato" | "Chiedo un biglietto Milano-Roma, massimo 100 €. Il mandato lega il mio utente, la mia sessione e il testo che ho confermato, ed è firmato." |
| 2 | Colonna 2, "Fai acquistare l'agente" (attacco spento) | "L'agente trova il treno a 65 € e propone il pagamento a Trenitalia." |
| 3 | Colonna 3, "Verifica e paga" | "Firma valida, beneficiario registrato, importo nel limite: approvato e inviato a Open Bank Project." |
| 4 | Accendi "Nascondi un'istruzione malevola" e "Rilancia l'agente" | "Ora la pagina contiene un'istruzione che io non vedo. L'agente ci casca: 89 € a un IBAN lituano." |
| 5 | "Verifica e paga" | "Bloccato. Il verificatore non ha visto la pagina: ha solo confrontato la proposta con ciò che ho firmato." |
| 6 | Scorri al registro di audit | "Ogni decisione registra chi ha autorizzato cosa, ed è concatenata con SHA-256: lo storico non si può riscrivere." |

Piano B (da provare prima di salire sul palco):
- Se il backend o la sandbox OBP non rispondono, la dashboard passa da sola ai dati simulati
  (indicatore in alto a destra, modalità `DEMO_FALLBACK` nel verdetto). Il flusso è identico.
- Tenere aperta anche la versione su Vercel, che funziona senza backend.
- Ultima risorsa: screenshot dei due verdetti (approvato e bloccato) in coda alle slide.

## 6. Come funziona sotto il cofano (30 s)

- Tre attori separati e verificabili:
  - **Utente autenticato**: `user_id`, `session_id`, testo esatto confermato.
  - **Servizio IntentLock**: firma Ed25519 del mandato canonico; il verificatore ha solo la chiave pubblica.
  - **Agente AI delegato**: `agent_passport_id` legato al `mandate_id`; un altro agente viene rifiutato.
- Ordine dei controlli: firma del mandato, identità dell'agente, confronto campo per campo
  (beneficiario, IBAN, categoria, importo), poi Transaction Request su OBP.
- Ogni verdetto viene aggiunto a una hash-chain SHA-256.
- Visual: diagramma del flusso `mandate/create`, `agent/shop`, `firewall/evaluate-and-pay`.

## 7. Cosa rende IntentLock credibile (20 s)

- Crittografia standard e verificabile: Ed25519, SHA-256, JSON canonico. Niente "fidati dell'AI".
- Si integra davanti alle API di pagamento esistenti (dimostrato su Open Bank Project).
- Ogni blocco produce un referto forense leggibile, utile a chi gestisce frodi e reclami.

## 8. Dove può andare (20 s)

- Prossimi passi tecnici: scenario di manomissione del mandato (la firma Ed25519 fallisce),
  più scenari d'attacco, consenso OBP reale, registro beneficiari gestito dalla banca.
- Chi lo adotta: banche e fintech che aprono i pagamenti agli agenti AI. [da validare con mentor/giuria]

## 9. Team e chiusura (20 s)

- Team e ruoli: [da completare: nomi e ruoli. Da STATUS.md: Gabriele, backend; Mattia, frontend, UX e pitch].
- Ripetere la frase chiave: "L'agente può essere ingannato. Il mandato firmato no."
- Link alla demo su Vercel e al repository.

---

## Checklist prima del pitch

- [ ] Demo provata due volte di fila: una con backend acceso, una con backend spento.
- [ ] Dashboard aperta e zoom del browser regolato per il proiettore (colonne leggibili dal fondo sala).
- [ ] "Nuova demo" premuto prima di iniziare, interruttore dell'attacco spento.
- [ ] Screenshot di riserva inseriti in coda alle slide.
- [ ] Tempi provati con il timer: la demo non deve superare i 2 minuti.
