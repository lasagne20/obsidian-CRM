/**
 * Intégrations configurables (facturation, LLM) : transport HTTP,
 * templates de devis et modal de génération. Le moteur (flows, auth,
 * opérations) vit dans markdown-crm ; ici uniquement la couche
 * Obsidian (requestUrl, Modal, settings).
 */

export { ObsidianHttpTransport } from './ObsidianHttpTransport';
export { QuoteModal } from './QuoteModal';
export type { QuoteModalContext } from './QuoteModal';
export { ModalAwareIntegrationManager } from './ModalAwareIntegrationManager';
export type {
    QuoteTemplate,
    QuoteTemplateLine
} from './QuoteTemplates';
export { loadQuoteTemplates, computeTotal } from './QuoteTemplates';
