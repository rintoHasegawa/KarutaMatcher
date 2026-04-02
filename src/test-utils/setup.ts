import '@testing-library/jest-dom/vitest';

// jsdom は HTMLDialogElement の showModal/close をサポートしていないためモック
HTMLDialogElement.prototype.showModal = HTMLDialogElement.prototype.showModal || function () { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close = HTMLDialogElement.prototype.close || function () { this.removeAttribute('open'); };
