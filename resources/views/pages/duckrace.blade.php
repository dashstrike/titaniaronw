@extends('layouts.app')

@section('title', 'Titania · Duck Race')

@push('head')
<script src="{{ asset('js/duckrace.js') }}?v={{ filemtime(public_path('js/duckrace.js')) }}" defer></script>
@endpush

@section('content')
<main class="container-fluid" id="duckRacePage" data-mode="race">
    <header class="card mb-3">
        <div class="card-body d-flex align-items-center justify-content-between flex-wrap gap-3">
            <div class="d-flex align-items-center gap-3">
                <iconify-icon icon="mdi:duck" class="text-warning fs-32" aria-hidden="true"></iconify-icon>
                <div><h1 class="h3 mb-1">Duck Race</h1><p id="duckStatus" class="text-muted mb-0" role="status">Checking administrator access…</p></div>
            </div>
            <div class="d-flex align-items-center gap-2" role="timer" aria-label="Race timer">
                <i class="fa-solid fa-stopwatch text-warning fs-4" aria-hidden="true"></i>
                <span id="duckTimer" class="h3 mb-0 font-monospace" aria-live="off">00:30.0</span>
            </div>
        </div>
    </header>
    @php
        $duckCatalog = [];
        foreach (['card' => config('auction.cards'), 'accessory' => config('accessory'), 'relic' => config('relic'), 'ymir' => config('ymir')] as $category => $items) {
            foreach ($items as $item) {
                $duckCatalog[] = ['category' => $category, 'id' => $item['id'], 'image' => asset($category === 'card' ? 'images/cards/icon_item_card_'.$item['id'].'_01.webp' : $item['image'])];
            }
        }
    @endphp
    <script type="application/json" id="duckItemCatalog">{!! json_encode($duckCatalog, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) !!}</script>
    <section id="duckPanel" class="card" hidden>
        <div class="card-header d-flex align-items-center gap-2 flex-wrap">
            <img id="duckItemImage" src="" width="44" height="44" class="flex-shrink-0" alt="">
            <div class="me-auto"><h2 id="duckItem" class="h5 mb-1"></h2><p id="duckCounts" class="text-muted mb-0"></p></div>
            <button id="duckRandomize" type="button" class="btn btn-outline-info d-inline-flex align-items-center justify-content-center" data-titania-tooltip="Shuffle the duck lanes before the race"><i class="fa-solid fa-shuffle lh-base me-2" aria-hidden="true"></i>Randomize Ducks</button>
            <button id="duckStart" type="button" class="btn btn-warning" data-titania-tooltip="Confirm and start this item's duck race" hidden>Start Race</button>
        </div>
        <div class="card-body">
            <div class="row g-3">
                <div class="col-12 col-xl-10"><canvas id="duckCanvas" width="1100" height="500" class="w-100" aria-label="Duck race animation" role="img"></canvas></div>
                <div id="duckPlacements" class="col-12 col-xl-2" hidden><h3 class="h5 mb-2"><i class="fa-solid fa-trophy text-warning me-2" aria-hidden="true"></i>Race results</h3><ol id="duckPlacementList" class="list-group list-group-numbered"></ol></div>
            </div>
        </div>
    </section>
    <a href="{{ route('auction') }}" class="btn btn-outline-secondary mb-3" data-titania-tooltip="Return to auction to receive an item or carry forward">Back to Auction</a>
</main>
@endsection
