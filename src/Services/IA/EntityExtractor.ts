import { Vault } from 'markdown-crm';
import { OllamaService } from './OllamaService';
import {
    ClassConfig,
    ExtractedEntity,
    ExtractionResult,
    OllamaExtractionResponse,
    PropertyConfig
} from './types';
import { t } from '../../i18n';

/**
 * Smart entity extraction service from text
 * Uses the class YAML configurations to guide the extraction
 */
export class EntityExtractor {
    private ollamaService: OllamaService;
    private vault: Vault;
    private availableClassNames: string[] = [];
    private classNamesExplicitlySet: boolean = false;

    constructor(ollamaService: OllamaService, vault: Vault, availableClassNames?: string[]) {
        this.ollamaService = ollamaService;
        this.vault = vault;
        if (availableClassNames !== undefined) {
            this.availableClassNames = availableClassNames;
            this.classNamesExplicitlySet = true;
        }
    }

    /**
     * Set the available class names
     */
    setAvailableClassNames(classNames: string[]): void {
        this.availableClassNames = classNames;
        this.classNamesExplicitlySet = true;
    }

    /**
     * Load all the available class configurations
     */
    async loadAvailableClasses(): Promise<ClassConfig[]> {
        const factory = this.vault.getDynamicClassFactory();
        if (!factory) {
            console.warn('No dynamic class factory available');
            return [];
        }

        const configManager = (factory as any).configManager;
        if (!configManager) {
            console.warn('No config manager available');
            return [];
        }

        const classConfigs: ClassConfig[] = [];

        // When class names were explicitly set, use them
        if (this.classNamesExplicitlySet) {
            if (this.availableClassNames.length === 0) {
                console.log('Class names explicitly set to empty array');
                return [];
            }
            
            console.log(`📋 Loading ${this.availableClassNames.length} classes:`, this.availableClassNames);
            for (const className of this.availableClassNames) {
                try {
                    const config = await configManager.getClassConfig(className);
                    classConfigs.push(config);
                    console.log(`✅ Loaded config for ${className}`);
                } catch (error: any) {
                    console.warn(`Could not load config for class ${className}:`, error);
                }
            }
            return classConfigs;
        }

        // Fallback: try auto-detection
        console.log('No class names provided, trying auto-detection...');
        try {
            // Try to get them from configManager.configs
            if (configManager.configs && typeof configManager.configs === 'object') {
                const configKeys = Object.keys(configManager.configs);
                console.log(`📋 Found ${configKeys.length} configs in configManager:`, configKeys);
                for (const className of configKeys) {
                    try {
                        const config = await configManager.getClassConfig(className);
                        classConfigs.push(config);
                    } catch (error: any) {
                        console.warn(`Could not load config for class ${className}:`, error);
                    }
                }
            }
        } catch(error) {
            console.error('Error loading classes:', error);
        }

        console.log(`✅ Loaded ${classConfigs.length} class configs`);
        return classConfigs;
    }

    /**
     * Build a system prompt for Ollama from the available classes
     */
    private buildSystemPrompt(classConfigs: ClassConfig[]): string {
        const classDescriptions = classConfigs.map(config => {
            const properties = Object.entries(config.properties)
                .map(([key, prop]) => {
                    const aliases = prop.aliases?.join(', ') || '';
                    const aliasesStr = aliases ? ` (aliases: ${aliases})` : '';

                    // Describe options for SelectProperty/MultiSelectProperty
                    const optionsStr = prop.options
                        ? ` [options: ${prop.options.map(o => o.name).join(', ')}]`
                        : '';

                    // Describe FileProperty (link to another entity)
                    let typeDescription = prop.type;
                    if (prop.type === 'FileProperty' && prop.classes) {
                        typeDescription = `${prop.type} (link to ${prop.classes.join(' or ')})`;
                    }

                    // Describe ObjectProperty (nested properties)
                    if (prop.type === 'ObjectProperty' && prop.properties) {
                        const subProps = Object.entries(prop.properties)
                            .map(([subKey, subProp]: [string, any]) => {
                                let subTypeDesc = subProp.type;
                                if (subProp.type === 'FileProperty' && subProp.classes) {
                                    subTypeDesc = `link to ${subProp.classes.join('/')}`;
                                }
                                return `${subKey}: ${subTypeDesc}`;
                            })
                            .join(', ');
                        typeDescription = `${prop.type} {${subProps}}`;
                    }

                    return `    - ${key}: ${typeDescription}${aliasesStr}${optionsStr}`;
                })
                .join('\n');

            return `  ${config.className}:\n${properties}`;
        }).join('\n\n');

        return `You are an assistant specialized in extracting structured information from text.

AVAILABLE CLASSES:
${classDescriptions}

INSTRUCTIONS:
1. Analyze the provided text and identify ONLY valid entities matching the classes above
2. IGNORE random text, linking words, and meaningless strings (e.g. "fdggddgdg", "abc123")
3. Extract ONLY entities with complete and relevant information
4. A Personne MUST have at least a full name (first + last name) or a valid email
5. A Lieu/Institution MUST have a meaningful name (not just random letters)
6. Give a confidence score (0-1) for each entity - use < 0.6 for doubtful entities
7. When a property has defined options, use ONLY those values
8. For dates, use the DD/MM/YYYY format
9. For French phone numbers, normalize to the international format (+33...)
10. When you detect several linked entities (e.g. Personne + Institution), extract them all
11. **CRITICAL**: Use ONLY the EXACT property names listed in the schemas above
12. **CRITICAL**: For the entity's main name, use the "nom" property (not "nomComplet", "name", etc.)
13. **EXTRACT ALL PROPERTIES** you can find in the text (phone, email, address, etc.)
14. **DO NOT CREATE** entities for existing wikilinks [[Name]] - they already exist

VALIDATION RULES:
- A Personne name must contain at least 2 capitalized words (e.g. "Marie Le Moine" yes, "fdggddgdg" no)
- Ignore isolated linking words: "de", "la", "à", "pour", "dans", "avec", etc.
- Ignore random meaningless character strings
- When a piece of information is uncertain or incomplete, DO NOT create the entity
- When you see a wikilink [[EntityName]], that entity ALREADY EXISTS, do NOT create it
- You can create relations to existing entities as wikilinks

SPECIAL TYPES HANDLING:
- FileProperty (link to an entity): extract just the linked entity's name (e.g. "Mairie de Saint Marcel")
- ObjectProperty (object with sub-properties): use an object with the sub-properties
  Example for "postes": {"institution": "Mairie de Saint Marcel", "poste": "Directrice"}
- MultiSelectProperty: use an array (e.g. ["client", "expert"])
- EmailProperty, PhoneProperty: normalize the format and extract ALL the phones/emails found

COMPLETE EXTRACTION EXAMPLES:
Text: "Marie Le Moine, de la mairie de Saint Marcel, me recontacte : 01.02.04.05.52"
Expected result:
{
  "entities": [
    {
      "type": "Personne",
      "confidence": 0.95,
      "data": {
        "nom": "Marie Le Moine",
        "phone": "+33102040552",
        "postes": {"institution": "Mairie de Saint Marcel", "poste": ""}
      }
    },
    {
      "type": "Institution",
      "confidence": 0.9,
      "data": {
        "nom": "Mairie de Saint Marcel"
      }
    }
  ]
}

IMPORTANT:
- Answer ONLY with a valid JSON object
- Do not add comments or explanations
- Favor QUALITY over QUANTITY - one valid entity beats 3 doubtful ones
- Answer format:
{
  "entities": [
    {
      "type": "ClassName",
      "confidence": 0.95,
      "data": {
        "property1": "value",
        "property2": "value"
      }
    }
  ],
  "reasoning": "Optional short explanation"
}`;
    }

    /**
     * Extract the existing wikilinks from the text
     */
    private extractExistingWikilinks(text: string): string[] {
        const wikilinkRegex = /\[\[([^\]]+)\]\]/g;
        const wikilinks: string[] = [];
        let match;
        
        while ((match = wikilinkRegex.exec(text)) !== null) {
            wikilinks.push(match[1]);
        }
        
        return wikilinks;
    }

    /**
     * Build the user prompt for the extraction
     */
    private buildUserPrompt(text: string, context?: { currentFile?: string }): string {
        let prompt = `Extract the entities from this text:\n\n"${text}"`;

        // Detect existing wikilinks
        const existingEntities = this.extractExistingWikilinks(text);
        if (existingEntities.length > 0) {
            prompt += `\n\nEXISTING ENTITIES (do not recreate):\n`;
            existingEntities.forEach(entity => {
                prompt += `  - [[${entity}]] (already exists)\n`;
            });
        }

        if (context?.currentFile) {
            prompt += `\nContext: this text comes from the file "${context.currentFile}"`;
        }

        return prompt;
    }

    /**
     * Extract the entities from a text
     */
    async extractFromText(
        text: string,
        context?: { currentFile?: string; currentClass?: string }
    ): Promise<ExtractionResult> {
        console.log('\n===== ENTITY EXTRACTION START =====');
        console.log('📝 Input text:', text);
        console.log('📋 Context:', context);
        
        try {
            // Load the available classes
            const classConfigs = await this.loadAvailableClasses();
            console.log('Available classes:', classConfigs.map(c => c.className));

            if (classConfigs.length === 0) {
                console.error('No classes available!');
                return {
                    entities: [],
                    error: t('entityExtraction.noClasses')
                };
            }

            // Build the prompts
            const systemPrompt = this.buildSystemPrompt(classConfigs);
            const userPrompt = this.buildUserPrompt(text, context);

            console.log('System prompt length:', systemPrompt.length);
            console.log('User prompt:', userPrompt);

            // Call Ollama
            console.log('Calling Ollama API...');
            const response = await this.ollamaService.generateJSON<OllamaExtractionResponse>(
                userPrompt,
                systemPrompt
            );

            console.log('Raw Ollama response:', JSON.stringify(response, null, 2));

            // Detect existing wikilinks to filter them out
            const existingWikilinks = this.extractExistingWikilinks(text);
            console.log('Existing wikilinks to exclude:', existingWikilinks);

            // Transform the response into ExtractedEntity[]
            console.log('Existing wikilinks to exclude:', existingWikilinks);

            // Transform the response into ExtractedEntity[]
            const entities: ExtractedEntity[] = response.entities
                .map((entity, i) => {
                    console.log(`Entity ${i + 1}:`, {
                        type: entity.type,
                        confidence: entity.confidence,
                        data: entity.data
                    });

                    return {
                        className: entity.type,
                        confidence: entity.confidence,
                        properties: entity.data,
                        rawText: text
                    };
                })
                .filter((entity) => {
                    // Filter out entities that match existing wikilinks
                    const entityName = entity.properties.nom || entity.properties.name;
                    if (entityName && existingWikilinks.includes(entityName)) {
                        console.log(`Filtering out existing entity: ${entityName}`);
                        return false;
                    }
                    return true;
                });

            console.log('EXTRACTION SUMMARY:');
            console.log('  Total entities:', entities.length);
            entities.forEach((e, i) => {
                console.log(`  ${i + 1}. ${e.className} (confidence: ${e.confidence})`);
                console.log('     Properties:', Object.keys(e.properties));
            });
            console.log('===== ENTITY EXTRACTION END =====\n');

            return {
                entities,
                rawResponse: JSON.stringify(response)
            };

        } catch (error: any) {
            console.error('Error extracting entities:', error);
            console.error('   Stack:', error.stack);
            console.log('===== ENTITY EXTRACTION END (ERROR) =====\n');
            return {
                entities: [],
                error: t('entityExtraction.error', { message: error.message })
            };
        }
    }

    /**
     * Validate that an extracted entity conforms to its class config
     */
    async validateEntity(entity: ExtractedEntity): Promise<{
        valid: boolean;
        errors: string[];
        warnings: string[];
    }> {
        const factory = this.vault.getDynamicClassFactory();
        if (!factory) {
            return { valid: false, errors: ['No factory available'], warnings: [] };
        }

        const configManager = (factory as any).configManager;
        const errors: string[] = [];
        const warnings: string[] = [];

        try {
            const config: ClassConfig = await configManager.getClassConfig(entity.className);

            // Check that the properties exist in the config
            for (const [propKey, propValue] of Object.entries(entity.properties)) {
                if (!config.properties[propKey]) {
                    warnings.push(t('entityExtraction.undefinedProperty', {
                        property: propKey,
                        className: entity.className
                    }));
                }
            }

            // Check the mandatory properties (when defined)
            // Note: the YAML config can be extended with required properties

            return {
                valid: errors.length === 0,
                errors,
                warnings
            };

        } catch (error: any) {
            return {
                valid: false,
                errors: [t('entityExtraction.validateError', { message: error.message })],
                warnings
            };
        }
    }

    /**
     * Enrich an extracted entity with the missing properties by
     * asking interactive questions (to be implemented in the modal)
     */
    async enrichEntity(
        entity: ExtractedEntity,
        missingProperties: string[]
    ): Promise<ExtractedEntity> {
        // This method will be used by the modal to complete the entity
        // For now, return the entity as is
        return entity;
    }
}
