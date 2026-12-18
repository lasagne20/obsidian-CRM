import { AgentService } from '../../src/Services/IA/AgentService';

/**
 * AgentService : tools branchés sur l'API markdown-crm.
 * Le mock de vault vérifie que TOUTES les écritures passent par
 * createFile / updatePropertyValue / update — jamais par des fichiers bruts.
 */
describe('AgentService', () => {
    let agent: AgentService;
    let mockVault: any;
    let confirmCalls: { tool: string; summary: string; args: any }[];
    let confirmResponse: boolean;
    let actionLogs: string[];

    let mockClasse: any;

    beforeEach(() => {
        confirmCalls = [];
        confirmResponse = true;
        actionLogs = [];
        mockClasse = {
            updatePropertyValue: jest.fn().mockResolvedValue(undefined),
            update: jest.fn().mockResolvedValue(undefined),
            getPath: () => 'Pers/Jean Dupont.md'
        };
        mockVault = {
            listFiles: jest.fn().mockResolvedValue([
                { path: 'Pers/Jean Dupont.md', name: 'Jean Dupont.md' },
                { path: 'Notes/2026-12-02 - compte-rendu.md', name: '2026-12-02 - compte-rendu.md' }
            ]),
            app: {
                getMetadata: jest.fn().mockImplementation(async (file: any) => {
                    if (file.path === 'Pers/Jean Dupont.md') {
                        return { classe: 'Personne', email: 'jean@dupont.fr' };
                    }
                    return { classe: 'Note' };
                })
            },
            getClasseFromName: jest.fn().mockReturnValue({ name: 'Personne' }),
            createFile: jest.fn().mockResolvedValue({ getPath: () => 'Pers/Jean Dupont.md' }),
            getFromFile: jest.fn().mockResolvedValue(mockClasse)
        };

        agent = new AgentService(mockVault, ['Personne', 'Note', 'Institution']);
        agent.confirmAction = async (action) => {
            confirmCalls.push(action);
            return confirmResponse;
        };
        agent.onAction = (log) => actionLogs.push(log);
    });

    describe('lister_classes', () => {
        it('retourne les classes disponibles', async () => {
            const result = JSON.parse(await agent.executeTool('lister_classes', {}));
            expect(result.classes).toEqual(['Personne', 'Note', 'Institution']);
        });
    });

    describe('chercher', () => {
        it('trouve par nom de fichier', async () => {
            const result = JSON.parse(await agent.executeTool('chercher', { requete: 'dupont' }));
            expect(result.resultats).toHaveLength(1);
            expect(result.resultats[0].chemin).toBe('Pers/Jean Dupont.md');
            expect(result.resultats[0].classe).toBe('Personne');
        });

        it('trouve dans les métadonnées', async () => {
            const result = JSON.parse(await agent.executeTool('chercher', { requete: 'jean@dupont' }));
            expect(result.resultats).toHaveLength(1);
        });

        it('trouve dans les métadonnées imbriquées (postes[].poste = Maire)', async () => {
            mockVault.app.getMetadata = jest.fn().mockImplementation(async (file: any) => {
                if (file.path === 'Pers/Jean Dupont.md') {
                    return {
                        classe: 'Personne',
                        postes: [{ institution: '[[mairie de Saint-Pierre-de-Mésage]]', poste: 'Maire' }]
                    };
                }
                return { classe: 'Note' };
            });
            const result = JSON.parse(await agent.executeTool('chercher', { requete: 'maire' }));
            expect(result.resultats).toHaveLength(1);
            expect(result.resultats[0].chemin).toBe('Pers/Jean Dupont.md');
        });

        it('filtre par classe', async () => {
            const result = JSON.parse(await agent.executeTool('chercher', { requete: 'compte', classe: 'Personne' }));
            expect(result.resultats).toHaveLength(0);
        });

        it('insensible aux tirets et aux accents : "saint pierre de mesage" trouve "Saint-Pierre-de-Mésage"', async () => {
            mockVault.listFiles = jest.fn().mockResolvedValue([
                { path: '3820 - Saint-Pierre-de-Mésage/Pers/Christian Masnada.md', name: 'Christian Masnada.md' },
                { path: 'Notes/autre.md', name: 'autre.md' }
            ]);
            mockVault.app.getMetadata = jest.fn().mockResolvedValue({ classe: 'Personne' });
            // Espaces au lieu des tirets, accents omis : formulation naturelle du modèle
            const result = JSON.parse(await agent.executeTool('chercher', { requete: 'saint pierre de mesage' }));
            expect(result.resultats).toHaveLength(1);
            expect(result.resultats[0].chemin).toBe('3820 - Saint-Pierre-de-Mésage/Pers/Christian Masnada.md');
        });

        it('requête en phrase : match par mots significatifs (stopwords ignorés)', async () => {
            mockVault.listFiles = jest.fn().mockResolvedValue([
                { path: '3820 - Saint-Pierre-de-Mésage/Pers/Christian Masnada.md', name: 'Christian Masnada.md' }
            ]);
            mockVault.app.getMetadata = jest.fn().mockResolvedValue({
                classe: 'Personne',
                postes: [{ institution: '[[3820 - Saint-Pierre-de-Mésage]]', poste: 'Maire' }]
            });
            // Le modèle passe la question entière comme requête
            const result = JSON.parse(await agent.executeTool('chercher', { requete: 'qui est le maire de saint pierre de mésage' }));
            expect(result.resultats).toHaveLength(1);
        });

        it('suggère de reformuler quand il n\'y a aucun résultat', async () => {
            const result = JSON.parse(await agent.executeTool('chercher', { requete: 'zzzzzz' }));
            expect(result.resultats).toHaveLength(0);
            expect(result.suggestion).toBeDefined();
        });
    });

    describe('creer_objet', () => {
        it('passe par vault.createFile (processes onCreate) après confirmation', async () => {
            const result = JSON.parse(await agent.executeTool('creer_objet', {
                classe: 'Personne',
                nom: 'Marie Martin',
                proprietes: { email: 'marie@martin.fr' }
            }));

            expect(confirmCalls).toHaveLength(1);
            expect(confirmCalls[0].tool).toBe('creer_objet');
            expect(mockVault.createFile).toHaveBeenCalledWith(
                expect.anything(),
                'Marie Martin',
                { properties: { email: 'marie@martin.fr' } }
            );
            expect(result.ok).toBe(true);
            expect(result.chemin).toBe('Pers/Jean Dupont.md');
        });

        it('refuse une classe inconnue sans appeler createFile', async () => {
            const result = JSON.parse(await agent.executeTool('creer_objet', {
                classe: 'Machin',
                nom: 'Test'
            }));
            expect(result.error).toBeDefined();
            expect(mockVault.createFile).not.toHaveBeenCalled();
        });

        it('respecte le refus utilisateur', async () => {
            confirmResponse = false;
            const result = JSON.parse(await agent.executeTool('creer_objet', {
                classe: 'Personne',
                nom: 'Marie Martin'
            }));
            expect(result.refused).toBe(true);
            expect(mockVault.createFile).not.toHaveBeenCalled();
        });

        it('mode auto : écrit sans confirmation', async () => {
            agent.setWriteMode('auto');
            agent.confirmAction = async () => { throw new Error('ne doit pas être appelé'); };
            const result = JSON.parse(await agent.executeTool('creer_objet', {
                classe: 'Personne',
                nom: 'Marie Martin'
            }));
            expect(result.ok).toBe(true);
        });
    });

    describe('creer_objet - validation du parent (rangement)', () => {
        // Config Personne : parents postes (ObjectProperty → institution
        // FileProperty) et lieu (FileProperty), comme Personne.yaml
        const personneConfig = {
            className: 'Personne',
            parents: [{ property: 'postes' }, { property: 'lieu' }],
            properties: {
                postes: {
                    type: 'ObjectProperty',
                    properties: {
                        institution: { type: 'FileProperty', classes: ['Institution', 'Lieu'] },
                        poste: { type: 'Property' }
                    }
                },
                lieu: { type: 'FileProperty', classes: ['Lieu'] }
            }
        };

        beforeEach(() => {
            mockVault.getDynamicClassFactory = () => ({
                getClassConfig: async (c: string) => c === 'Personne' ? personneConfig : undefined
            });
        });

        it('refuse la création quand aucun parent n\'est fourni', async () => {
            const result = JSON.parse(await agent.executeTool('creer_objet', {
                classe: 'Personne', nom: 'Marie Martin', proprietes: { email: 'a@b.fr' }
            }));
            expect(result.error).toBeDefined();
            expect(result.error).toContain('must be attached to a parent');
            expect(mockVault.createFile).not.toHaveBeenCalled();
            // Pas de confirmation demandée pour une création vouée à mal se ranger
            expect(confirmCalls).toHaveLength(0);
        });

        it('refuse la création quand le parent référencé n\'existe pas dans le vault', async () => {
            const result = JSON.parse(await agent.executeTool('creer_objet', {
                classe: 'Personne',
                nom: 'Marie Martin',
                proprietes: { postes: [{ institution: '[[Institution Fantôme]]', poste: 'Directrice' }] }
            }));
            expect(result.error).toBeDefined();
            expect(result.error).toContain('does not exist in the vault');
            expect(mockVault.createFile).not.toHaveBeenCalled();
        });

        it('crée quand le parent référencé existe (lien imbriqué validé)', async () => {
            const result = JSON.parse(await agent.executeTool('creer_objet', {
                classe: 'Personne',
                nom: 'Marie Martin',
                proprietes: {
                    postes: [{ institution: '[[Jean Dupont]]', poste: 'Directrice' }]
                }
            }));
            expect(result.ok).toBe(true);
            expect(mockVault.createFile).toHaveBeenCalled();
        });

        it('valide aussi les parents de type FileProperty direct (lieu)', async () => {
            const ok = JSON.parse(await agent.executeTool('creer_objet', {
                classe: 'Personne',
                nom: 'Marie Martin',
                proprietes: { lieu: '[[Jean Dupont]]' }
            }));
            expect(ok.ok).toBe(true);

            const ko = JSON.parse(await agent.executeTool('creer_objet', {
                classe: 'Personne',
                nom: 'Marie Martin',
                proprietes: { lieu: '[[Nulle Part]]' }
            }));
            expect(ko.error).toContain('does not exist in the vault');
        });
    });

    describe('chercher_web', () => {
        it('n\'est pas exposé tant que webSearch n\'est pas fourni', () => {
            expect(agent.getTools().map((t) => t.name)).not.toContain('chercher_web');
        });

        it('est exposé et exécuté quand webSearch est fourni', async () => {
            agent.webSearch = async (q) => JSON.stringify({ resultats: [{ titre: 'TE38', url: 'https://te38.fr' }], requete: q });
            expect(agent.getTools().map((t) => t.name)).toContain('chercher_web');

            const result = JSON.parse(await agent.executeTool('chercher_web', { requete: 'TE38' }));
            expect(result.resultats[0].url).toBe('https://te38.fr');
        });

        it('retourne une erreur propre si la recherche web échoue', async () => {
            agent.webSearch = async () => { throw new Error('timeout'); };
            const result = JSON.parse(await agent.executeTool('chercher_web', { requete: 'x' }));
            expect(result.error).toContain('timeout');
        });
    });

    describe('maj_propriete', () => {
        it('passe par classe.updatePropertyValue après confirmation', async () => {
            const result = JSON.parse(await agent.executeTool('maj_propriete', {
                chemin: 'Pers/Jean Dupont.md',
                propriete: 'email',
                valeur: 'nouveau@dupont.fr'
            }));

            expect(mockVault.getFromFile).toHaveBeenCalledWith({ path: 'Pers/Jean Dupont.md' });
            expect(mockClasse.updatePropertyValue).toHaveBeenCalledWith('email', 'nouveau@dupont.fr');
            expect(result.ok).toBe(true);
        });
    });

    describe('ranger', () => {
        it('passe par classe.update après confirmation', async () => {
            const result = JSON.parse(await agent.executeTool('ranger', {
                chemin: 'Pers/Jean Dupont.md'
            }));
            expect(mockClasse.update).toHaveBeenCalled();
            expect(result.ok).toBe(true);
        });
    });

    describe('runAgentLoop', () => {
        it('exécute les tool_calls et renvoie la réponse finale', async () => {
            const messages: any[] = [{ role: 'user', content: 'Liste les classes' }];
            let callCount = 0;
            const mockOllama = {
                chat: jest.fn().mockImplementation(async (msgs: any[]) => {
                    callCount++;
                    if (callCount === 1) {
                        return {
                            role: 'assistant',
                            content: '',
                            tool_calls: [{
                                function: { name: 'lister_classes', arguments: '{}' }
                            }]
                        };
                    }
                    return { role: 'assistant', content: 'Voici les classes.' };
                })
            };

            const final = await agent.runAgentLoop(mockOllama, messages);

            expect(final).toBe('Voici les classes.');
            expect(mockOllama.chat).toHaveBeenCalledTimes(2);
            // Historique enrichi : user, assistant(tool_calls), tool, assistant
            expect(messages).toHaveLength(4);
            expect(messages[2].role).toBe('tool');
            expect(JSON.parse(messages[2].content).classes).toEqual(['Personne', 'Note', 'Institution']);
        });

        it('collecte les chemins référencés pendant la boucle (liens cliquables)', async () => {
            const messages: any[] = [{ role: 'user', content: 'Qui est le maire ?' }];
            let callCount = 0;
            const mockOllama = {
                chat: jest.fn().mockImplementation(async () => {
                    callCount++;
                    if (callCount === 1) {
                        return {
                            role: 'assistant',
                            content: '',
                            tool_calls: [{
                                function: { name: 'chercher', arguments: { requete: 'dupont', classe: 'Personne' } }
                            }]
                        };
                    }
                    return { role: 'assistant', content: 'Le maire est Jean Dupont.' };
                })
            };

            await agent.runAgentLoop(mockOllama, messages);

            // Les résultats de chercher sont exposés pour la linkification
            expect(agent.lastReferencedPaths).toContain('Pers/Jean Dupont.md');
        });

        it('s\'arrête après la limite d\'itérations', async () => {
            const messages: any[] = [{ role: 'user', content: 'x' }];
            const mockOllama = {
                chat: jest.fn().mockResolvedValue({
                    role: 'assistant',
                    content: '',
                    tool_calls: [{ function: { name: 'lister_classes', arguments: '{}' } }]
                })
            };
            const final = await agent.runAgentLoop(mockOllama, messages);
            expect(final).toContain('action limit');
            expect(mockOllama.chat).toHaveBeenCalledTimes(8);
        });

        it('rappelle la recherche quand le modèle répond sans avoir cherché', async () => {
            const messages: any[] = [{ role: 'user', content: 'Qui est le maire de Saint-Pierre-de-Mésage ?' }];
            let callCount = 0;
            const onRestart = jest.fn();
            agent.onRestart = onRestart;
            const mockOllama = {
                chat: jest.fn().mockImplementation(async () => {
                    callCount++;
                    if (callCount === 1) {
                        // Réponse "je n'ai pas accès aux données" sans tool
                        return { role: 'assistant', content: 'Je ne dispose pas des données.' };
                    }
                    return { role: 'assistant', content: 'D\'après le vault, le maire est Jean Dupont.' };
                })
            };

            const final = await agent.runAgentLoop(mockOllama, messages);

            expect(mockOllama.chat).toHaveBeenCalledTimes(2);
            expect(final).toContain('Jean Dupont');
            expect(onRestart).toHaveBeenCalledTimes(1);
            // Le rappel est dans l'historique
            const reminder = messages.find((m: any) => m.role === 'user' && String(m.content).startsWith('Reminder'));
            expect(reminder).toBeDefined();
        });

        it('relance quand la réponse affirme une absence après une seule recherche', async () => {
            // Scénario TE38 : le modèle trouve l'institution mais conclut
            // "ne précise pas le poste" sans avoir cherché les fiches
            // Personne → rappel "creuse plus" + second passage.
            const messages: any[] = [{ role: 'user', content: 'Qui est le président de TE38 ?' }];
            let callCount = 0;
            const onRestart = jest.fn();
            agent.onRestart = onRestart;
            const mockOllama = {
                chat: jest.fn().mockImplementation(async () => {
                    callCount++;
                    if (callCount === 1 || callCount === 3) {
                        // 1 tool_call au 1er passage, puis à nouveau après le rappel
                        return {
                            role: 'assistant',
                            content: '',
                            tool_calls: [{ function: { name: 'chercher', arguments: { requete: 'TE38' } } }]
                        };
                    }
                    if (callCount === 2) {
                        // Affirme l'absence après 1 seul tool_call
                        return { role: 'assistant', content: 'Le fichier CRM pour TE38 ne précise pas le poste de président. Aucune information disponible dans le vault.' };
                    }
                    return { role: 'assistant', content: 'D\'après le vault, le président de TE38 est Bertrand Lachat.' };
                })
            };

            const final = await agent.runAgentLoop(mockOllama, messages);

            expect(final).toContain('Bertrand Lachat');
            expect(onRestart).toHaveBeenCalledTimes(1);
            // Le rappel "creuse" demande d'autres mots-clés, pas juste "chercher d'abord"
            const reminder = messages.find((m: any) => m.role === 'user' && String(m.content).startsWith('Reminder'));
            expect(reminder).toBeDefined();
            expect(String(reminder.content)).toContain('other keywords');
        });

        it('accepte une absence affirmée après 2 recherches (pas de relance)', async () => {
            const messages: any[] = [{ role: 'user', content: 'Qui est le président de TE38 ?' }];
            let callCount = 0;
            const onRestart = jest.fn();
            agent.onRestart = onRestart;
            const mockOllama = {
                chat: jest.fn().mockImplementation(async () => {
                    callCount++;
                    if (callCount === 1) {
                        return {
                            role: 'assistant',
                            content: '',
                            tool_calls: [
                                { function: { name: 'chercher', arguments: { requete: 'TE38' } } },
                                { function: { name: 'chercher', arguments: { requete: 'président' } } }
                            ]
                        };
                    }
                    return { role: 'assistant', content: 'Aucune information sur un président dans le vault.' };
                })
            };

            const final = await agent.runAgentLoop(mockOllama, messages);

            expect(final).toContain('Aucune information');
            expect(onRestart).not.toHaveBeenCalled();
        });

        it('claimsAbsence détecte les formulations d\'absence', () => {
            expect(AgentService.claimsAbsence('Aucune information disponible dans le vault.')).toBe(true);
            expect(AgentService.claimsAbsence('Le fichier ne précise pas le poste.')).toBe(true);
            expect(AgentService.claimsAbsence('Cette information est introuvable.')).toBe(true);
            expect(AgentService.claimsAbsence('Je ne dispose pas des données.')).toBe(true);
            expect(AgentService.claimsAbsence('Le président est Bertrand Lachat.')).toBe(false);
            expect(AgentService.claimsAbsence('')).toBe(false);
        });

        it('pas de rappel pour les messages de conversation (salutations)', async () => {
            const messages: any[] = [{ role: 'user', content: 'Bonjour, merci pour ton aide' }];
            const mockOllama = {
                chat: jest.fn().mockResolvedValue({ role: 'assistant', content: 'Avec plaisir !' })
            };
            const final = await agent.runAgentLoop(mockOllama, messages);
            expect(final).toBe('Avec plaisir !');
            expect(mockOllama.chat).toHaveBeenCalledTimes(1);
        });

        it('renvoie les tool_calls avec arguments en OBJET (Ollama 400 sinon)', async () => {
            // Ollama en streaming renvoie arguments en chaîne JSON accumulée ;
            // renvoyer cette chaîne dans l'historique fait rejeter la requête
            // suivante avec HTTP 400 "Value looks like object, but can't
            // find closing '}' symbol". L'historique doit contenir un objet.
            const messages: any[] = [{ role: 'user', content: 'Liste les classes' }];
            let callCount = 0;
            const mockOllama = {
                chat: jest.fn().mockImplementation(async () => {
                    callCount++;
                    if (callCount === 1) {
                        return {
                            role: 'assistant',
                            content: '',
                            tool_calls: [{ function: { name: 'lister_classes', arguments: '{}' } }]
                        };
                    }
                    return { role: 'assistant', content: 'Voici les classes.' };
                })
            };

            await agent.runAgentLoop(mockOllama, messages);

            const assistantToolMsg = messages.find(
                (m: any) => m.role === 'assistant' && Array.isArray(m.tool_calls)
            );
            expect(assistantToolMsg).toBeDefined();
            expect(typeof assistantToolMsg.tool_calls[0].function.arguments).toBe('object');
            expect(assistantToolMsg.tool_calls[0].function.arguments).toEqual({});
        });

        it('assainit un historique hérité dont les arguments sont des chaînes', async () => {
            // Session précédente : tool_calls avec arguments chaîne (valide,
            // ou tronqué) stockés dans l'historique persistant du chat.
            const messages: any[] = [
                { role: 'user', content: 'cherche jean' },
                {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                        { function: { name: 'chercher', arguments: '{"requete":"jean"}' } },
                        { function: { name: 'chercher', arguments: '{"requete":"je' } }
                    ]
                },
                { role: 'tool', content: '{"resultats":[]}', tool_name: 'chercher' },
                { role: 'user', content: 'et maintenant ?' }
            ];
            const mockOllama = {
                chat: jest.fn().mockResolvedValue({ role: 'assistant', content: 'Rien trouvé.' })
            };

            await agent.runAgentLoop(mockOllama, messages);

            // Le premier appel reçoit un historique aux arguments OBJET :
            // chaîne valide parsée, chaîne tronquée remplacée par {}
            const firstCallMessages = mockOllama.chat.mock.calls[0][0];
            const inherited = firstCallMessages.find(
                (m: any) => m.role === 'assistant' && Array.isArray(m.tool_calls)
            );
            expect(inherited.tool_calls[0].function.arguments).toEqual({ requete: 'jean' });
            expect(inherited.tool_calls[1].function.arguments).toEqual({});
        });
    });

    describe('getTools', () => {
        it('expose 6 tools au format Ollama', () => {
            const tools = agent.getTools();
            expect(tools.map(t => t.name)).toEqual([
                'lister_classes', 'schema_classe', 'chercher',
                'creer_objet', 'maj_propriete', 'ranger'
            ]);
            for (const tool of tools) {
                expect(tool.parameters.type).toBe('object');
                expect(typeof tool.description).toBe('string');
            }
        });
    });
});
