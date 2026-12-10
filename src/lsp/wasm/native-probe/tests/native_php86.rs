use phpantom_lsp::{Backend, types::PhpVersion};
use tower_lsp_server::{LanguageServer, gen_lsp_types::*};

fn backend(minor: u8) -> Backend {
    let backend = Backend::new_headless();
    backend.set_php_version(PhpVersion::new(8, minor));
    backend
}

async fn open(backend: &Backend, uri: &Uri, source: &str) {
    backend
        .did_open(DidOpenTextDocumentParams {
            text_document: TextDocumentItem {
                uri: uri.clone(),
                language_id: "php".to_string().into(),
                version: 1,
                text: source.to_string(),
            },
        })
        .await;
}

async fn complete(backend: &Backend, uri: &Uri, source: &str) -> Vec<CompletionItem> {
    let response = backend
        .completion(CompletionParams {
            text_document_position_params: TextDocumentPositionParams {
                text_document: TextDocumentIdentifier { uri: uri.clone() },
                position: Position {
                    line: source.lines().count() as u32 - 1,
                    character: source.lines().last().unwrap().encode_utf16().count() as u32,
                },
            },
            work_done_progress_params: Default::default(),
            partial_result_params: Default::default(),
            context: None,
        })
        .await
        .unwrap();

    match response {
        Some(CompletionResponse::CompletionItemList(items)) => items,
        Some(CompletionResponse::CompletionList(list)) => list.items,
        None => Vec::new(),
    }
}

fn documentation(item: &CompletionItem) -> String {
    match &item.documentation {
        Some(Documentation::MarkupContent(markup)) => markup.value.clone(),
        Some(Documentation::String(text)) => text.clone(),
        None => String::new(),
    }
}

#[tokio::test]
async fn clamp_is_versioned_at_php_86_and_resolves_official_stub_metadata() {
    for (minor, expected) in [(5, false), (6, true)] {
        let backend = backend(minor);
        let uri = Uri::parse(&format!("file:///php86/clamp-8-{minor}.php")).unwrap();
        let source = "<?php\nclamp";
        open(&backend, &uri, source).await;
        let items = complete(&backend, &uri, source).await;
        let item = items.iter().find(|item| {
            item.label == "clamp"
                || item.filter_text.as_deref() == Some("clamp")
                || item
                    .data
                    .as_ref()
                    .and_then(|data| data.get("m"))
                    .and_then(|name| name.as_str())
                    == Some("clamp")
        });
        assert_eq!(item.is_some(), expected, "PHP 8.{minor}: {items:?}");

        if let Some(item) = item {
            let resolved = backend.completion_resolve(item.clone()).await.unwrap();
            let docs = documentation(&resolved);
            assert!(
                docs.contains("function clamp(mixed $value, mixed $min, mixed $max): mixed;"),
                "{docs:?}"
            );
            assert!(
                docs.contains("Restrict a value to a given range"),
                "{docs:?}"
            );
        }
    }
}

#[tokio::test]
async fn php86_partial_application_preserves_invoked_return_completion_and_hover() {
    let backend = backend(6);
    let uri = Uri::parse("file:///php86/partial-application.php").unwrap();
    let source = concat!(
        "<?php\n",
        "class LoadedUser { public function displayName(): string { return ''; } }\n",
        "function loadUser(int $id, string $locale): LoadedUser { return new LoadedUser(); }\n",
        "$factory = loadUser(?, ...);\n",
        "$factory(123, 'ja')->",
    );
    open(&backend, &uri, source).await;
    let items = complete(&backend, &uri, source).await;
    assert!(
        items.iter().any(|item| item.label.contains("displayName")),
        "PHP 8.6 PFA invocation should retain the wrapped callable return type: {items:?}"
    );

    let invocation_marker = "$factory = loadU";
    let load_user_offset = source.find(invocation_marker).unwrap() + invocation_marker.len();
    let prefix = &source[..load_user_offset];
    let position = Position {
        line: prefix.lines().count() as u32 - 1,
        character: prefix.lines().last().unwrap().encode_utf16().count() as u32,
    };
    let hover = backend
        .hover(HoverParams {
            text_document_position_params: TextDocumentPositionParams {
                text_document: TextDocumentIdentifier { uri },
                position,
            },
            work_done_progress_params: Default::default(),
        })
        .await
        .unwrap();
    let hover = format!(
        "{:?}",
        hover.expect("hover on PHP 8.6 partial-application target")
    );
    assert!(hover.contains("loadUser"), "{hover}");
    assert!(hover.contains("LoadedUser"), "{hover}");
}
