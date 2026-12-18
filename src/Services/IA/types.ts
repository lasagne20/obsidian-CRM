/**
 * Types for AI-powered entity extraction
 */

/**
 * Configuration d'une classe extraite du fichier YAML
 */
export interface ClassConfig {
    className: string;
    classIcon: string;
    properties: Record<string, PropertyConfig>;
    parent?: {
        property: string;
        folder: string;
    };
    parents?: Array<{
        property: string;
        folder: string;
    }>;
}

/**
 * Property configuration
 */
export interface PropertyConfig {
    type: string;
    aliases?: string[];
    title?: string;
    tooltip?: string;
    icon?: string;
    options?: Array<{ name: string; color?: string }>;
    classes?: string[];
    properties?: Record<string, PropertyConfig>;
    unit?: string;
}

/**
 * Entity extracted from the text
 */
export interface ExtractedEntity {
    className: string;
    confidence: number; // 0-1
    properties: Record<string, any>;
    rawText?: string;
}

/**
 * Extraction result
 */
export interface ExtractionResult {
    entities: ExtractedEntity[];
    rawResponse?: string;
    error?: string;
}

/**
 * Extraction request
 */
export interface ExtractionRequest {
    text: string;
    availableClasses: ClassConfig[];
    context?: {
        currentFile?: string;
        currentClass?: string;
    };
}

/**
 * Options pour Ollama
 */
export interface OllamaOptions {
    url: string;
    model: string;
    temperature?: number;
}

/**
 * Ollama API response
 */
export interface OllamaResponse {
    model: string;
    created_at: string;
    response: string;
    done: boolean;
    context?: number[];
    total_duration?: number;
    load_duration?: number;
    prompt_eval_count?: number;
    prompt_eval_duration?: number;
    eval_count?: number;
    eval_duration?: number;
}

/**
 * Structured response expected from Ollama for the extraction
 */
export interface OllamaExtractionResponse {
    entities: Array<{
        type: string; //ClassName
        confidence: number;
        data: Record<string, any>;
    }>;
    reasoning?: string;
}
