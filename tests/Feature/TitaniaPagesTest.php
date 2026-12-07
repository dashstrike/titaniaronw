<?php

namespace Tests\Feature;

use DOMDocument;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class TitaniaPagesTest extends TestCase
{
    public function test_laravel_pages_reject_privileged_or_invalid_browser_keys(): void
    {
        $serviceKey = 'header.'.rtrim(strtr(base64_encode('{"role":"service_role"}'), '+/', '-_'), '=').'.signature';
        foreach (['sb_secret_review_test', $serviceKey, 'invalid-key'] as $key) {
            config(['app.debug' => false, 'titania.supabase_publishable_key' => $key]);
            $this->get('/dashboard')->assertStatus(503)->assertDontSee($key, false);
        }
    }

    public function test_laravel_pages_accept_public_browser_keys(): void
    {
        $anonKey = 'header.'.rtrim(strtr(base64_encode('{"role":"anon"}'), '+/', '-_'), '=').'.signature';
        foreach (['sb_publishable_review_test', $anonKey, ''] as $key) {
            config(['titania.supabase_publishable_key' => $key]);
            $this->get('/dashboard')->assertOk();
        }
    }

    public function test_missing_page_uses_titania_error_template(): void
    {
        $this->get('/page-that-does-not-exist')->assertNotFound()
            ->assertSee('Page not found')
            ->assertSee('vendor/darkone/css/style.min.css', false)
            ->assertSee('Return to Titania');
    }

    public static function pages(): array
    {
        return [
            ['/login', 'authScreen'],
            ['/help', 'titania-content'],
            ['/members', 'authScreen'],
            ['/dashboard', 'teamsWrap'],
            ['/guild-league', 'teamsWrap'],
            ['/siege', 'teamsWrap'],
            ['/attendance', 'teamsWrap'],
            ['/public/guild-league', 'content'],
            ['/public/guild-league/AnYhdjs22Sdd123', 'content'],
            ['/public/siege', 'content'],
            ['/public/siege/AnYhdjs22Sdd123', 'content'],
            ['/public/polarity-zone', 'content'],
            ['/member?id=existing-member', 'memberName'],
            ['/parties', 'partyGrid'],
            ['/users', 'usersList'],
            ['/member-import-preview', 'state'],
            ['/guild-runs', 'createRunForm'],
            ['/guild-runs-history', 'loading'],
            ['/titaniaruns', 'loading'],
            ['/auction', 'auctionRegisterForm'],
            ['/duckrace', 'duckRacePage'],
            ['/duckresult', 'duckRacePage'],
            ['/titaniaauction', 'auctionRegisterForm'],
            ['/pvp-guild-league', 'pvpData'],
            ['/pvp-siege', 'titania-content'],
        ];
    }

    #[DataProvider('pages')]
    public function test_pages_preserve_workflow_hooks_and_resolve_local_assets(string $url, string $element): void
    {
        // Rendering must not require any new Laravel database or Supabase network call.
        config(['database.default' => 'not-configured']);

        $response = $this->get($url)->assertOk()
            ->assertSee('id="'.$element.'"', false)
            ->assertSee('vendor/darkone/css/style.min.css', false)
            ->assertDontSee('./pub/', false)
            ->assertDontSee('data:image/webp;base64,', false);
        if ($url !== '/duckresult') {
            $response->assertSee('images/titania-logo.webp', false);
        }

        $document = new DOMDocument;
        @$document->loadHTML($response->getContent());
        $ids = [];
        foreach ($document->getElementsByTagName('*') as $node) {
            if ($node->hasAttribute('id')) {
                $id = $node->getAttribute('id');
                $this->assertNotContains($id, $ids, 'Duplicate DOM ID: '.$id);
                $ids[] = $id;
            }
        }
        foreach ($document->getElementsByTagName('a') as $link) {
            $this->assertStringNotContainsString('.html', $link->getAttribute('href'));
            if ($link->hasAttribute('data-planner-event')) {
                $this->assertStringNotContainsString('#', $link->getAttribute('href'));
            }
        }
        foreach (['script' => 'src', 'link' => 'href', 'img' => 'src'] as $tag => $attribute) {
            foreach ($document->getElementsByTagName($tag) as $node) {
                $asset = $node->getAttribute($attribute);
                if ($asset === '' || str_starts_with($asset, 'data:')) {
                    continue;
                }
                $host = parse_url($asset, PHP_URL_HOST);
                if ($host && $host !== parse_url(asset('/'), PHP_URL_HOST)) {
                    $this->fail('Browser assets must be served locally: '.$asset);
                }
                $assetPath = ltrim(parse_url($asset, PHP_URL_PATH), './');
                $this->assertFileExists(public_path($assetPath), 'Missing asset: '.$asset);
            }
        }
        foreach (['vendor/datatables/jquery.min.js', 'vendor/select2/select2.min.js', 'vendor/sweetalert2/sweetalert2.all.min.js', 'vendor/supabase/supabase.js', 'vendor/iconify/icons.js'] as $library) {
            $matches = 0;
            foreach ($document->getElementsByTagName('script') as $script) {
                if (str_ends_with(parse_url($script->getAttribute('src'), PHP_URL_PATH) ?? '', '/'.$library)) {
                    $matches++;
                }
            }
            $this->assertSame(1, $matches, 'Shared library must load once: '.$library);
        }
    }

    public function test_only_public_supabase_configuration_is_rendered(): void
    {
        config([
            'titania.supabase_url' => 'https://example.supabase.co',
            'titania.supabase_publishable_key' => 'sb_publishable_example',
            'titania.service_role_key' => 'private-service-key-do-not-render',
        ]);

        $this->get('/dashboard')->assertOk()
            ->assertSee('sb_publishable_example', false)
            ->assertDontSee('private-service-key-do-not-render', false);
    }

    public function test_private_files_and_arbitrary_views_are_not_routed(): void
    {
        foreach (['/.env', '/composer.json', '/sql/titania_setup.sql', '/missing.html', '/layouts/app.html'] as $url) {
            $this->get($url)->assertNotFound();
        }
    }

    public function test_public_duck_result_catalog_is_valid_json(): void
    {
        $html = $this->get('/duckresult')->assertOk()->getContent();
        $this->assertSame(1, preg_match('~<script type="application/json" id="duckItemCatalog">(.*?)</script>~s', $html, $matches));
        $catalog = json_decode($matches[1], true, 512, JSON_THROW_ON_ERROR);
        $this->assertNotEmpty($catalog);
        $this->assertArrayHasKey('image', $catalog[0]);
    }

    public function test_management_urls_select_their_own_page_on_refresh(): void
    {
        foreach (['dashboard' => 'dashboard', 'members' => 'manage_members', 'guild-league' => 'guild_league', 'siege' => 'siege', 'attendance' => 'attendance'] as $path => $event) {
            $this->get('/'.$path)->assertOk()
                ->assertSee('data-planner-event="'.$event.'"', false);
        }
    }

    public function test_job_map_points_to_existing_images(): void
    {
        $map = json_decode(file_get_contents(public_path('images/job/job-icons.json')), true, 512, JSON_THROW_ON_ERROR);
        $this->assertNotEmpty($map);
        foreach ($map as $image) {
            $this->assertFileExists(public_path('images/job/'.$image));
        }
    }

    public function test_legacy_urls_redirect_to_clean_routes_with_query_parameters(): void
    {
        foreach (['index', 'guild-league', 'siege', 'polarity-zone', 'member', 'parties', 'users',
            'member-import-preview', 'guild-runs', 'guild-runs-history', 'titaniaruns'] as $page) {
            $this->get('/'.$page.'.html?id=existing-member&code=example-code')
                ->assertStatus(301)
                ->assertRedirect(route($page === 'index' ? 'dashboard' : $page, ['id' => 'existing-member', 'code' => 'example-code']));
        }
        foreach (['/', '/home', '/index'] as $url) {
            $this->get($url.'?code=example-code')->assertRedirect(route('dashboard', ['code' => 'example-code']));
        }
    }
}
