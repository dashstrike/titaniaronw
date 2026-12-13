@extends('layouts.app')

@section('title', 'Titania · Duck Result')

@push('head')
<link rel="stylesheet" href="{{ asset('css/guild-runs.css') }}?v={{ filemtime(public_path('css/guild-runs.css')) }}">
<link rel="stylesheet" href="{{ asset('css/auction-relic.css') }}?v={{ filemtime(public_path('css/auction-relic.css')) }}">
<script src="{{ asset('js/duckrace.js') }}?v={{ filemtime(public_path('js/duckrace.js')) }}" defer></script>
@endpush

@section('content')
<header class="card d-flex flex-row align-items-center justify-content-between flex-wrap gap-3 p-3 mb-4">
    <div class="d-flex align-items-center gap-3 flex-wrap">
    <div class="d-flex align-items-center gap-2">
        <img src="{{ asset('images/titania-logo.webp') }}" width="46" height="46" alt="Titania">
        <div><strong>TITANIA AUCTION</strong><div class="small text-muted">Duck Race Results</div></div>
    </div>
    @include('partials.discord-button', ['mobile' => false])
    </div>
    @include('partials.theme-toggle')
    @include('partials.discord-button', ['mobile' => true])
</header>
<main class="container-fluid" id="duckRacePage" data-mode="result">
    <h1 class="h3 mb-3">Duck Race Results</h1>
    <p id="duckStatus" role="status">Loading completed races…</p>
    <div id="duckResultsList" class="row g-3 mb-3" hidden></div>
    @php
        $duckCatalog = [];
        foreach (['card' => config('auction.cards'), 'accessory' => config('accessory'), 'relic' => config('relic'), 'ymir' => config('ymir')] as $category => $items) {
            foreach ($items as $item) {
                $duckCatalog[] = [
                    'category' => $category,
                    'id' => $item['id'],
                    'image' => asset($category === 'card' ? 'images/cards/icon_item_card_'.$item['id'].'_01.webp' : $item['image']),
                ];
            }
        }
    @endphp
    <script type="application/json" id="duckItemCatalog">{!! json_encode($duckCatalog, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) !!}</script>
    <section id="duckPanel" class="row g-3 mb-3" hidden></section>
    <a href="{{ route('duckresult') }}" class="btn btn-outline-secondary" data-titania-tooltip="View all duck race winners">All Results</a>
</main>
@endsection
